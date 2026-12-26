import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import { getEmployeePermissions, hasPermission } from "../_shared/permissions.js";

import { isSurveyOpen, fetchRecipientEmployees } from "../_shared/survey-targeting.js";

import { cronAuthorized, emailKind, processSurveyEmail } from "../_shared/survey-email.js";
import { fetchSurveyQuota, quotaArgs, quotaPreview } from "../_shared/email-quota.js";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: object, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json" },
});
const fail = (error: string, status: number) => json({ error }, status);
type EmployeeAccess = {
  id: string | number;
  role?: string;
  employee_positions?: { position?: { position_permissions?: { permission?: { key?: string } }[] } }[];
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("Método não permitido.", 405);

  try {
    const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get("Authorization") || "")?.[1];
    const cronHeader = req.headers.get("x-dubral-cron-secret");
    const scheduled = cronHeader !== null;
    if (scheduled ? !cronAuthorized(cronHeader, Deno.env.get("DUBRAL_CRON_SECRET")) : !token) {
      return fail("Sessão inválida ou pedido automático não autorizado.", 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SERVICE_ROLE_KEY");
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    if (!supabaseUrl || !serviceRoleKey || !resendApiKey) {
      return fail("Configuração do servidor incompleta.", 500);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const usageKey = Deno.env.get("RESEND_USAGE_API_KEY") || resendApiKey;
    let surveyLink: string;
    try {
      const url = new URL(Deno.env.get("APP_URL") || "");
      if (url.protocol !== "https:" || url.username || url.password) throw new Error("URL inválido");
      surveyLink = url.origin;
    } catch { return fail("APP_URL inválido na configuração do servidor.", 500); }

    if (scheduled) {
      const now = new Date().toISOString();
      const deadline = Date.now()+40000;
      const {data: surveys, error} = await adminClient.from("surveys").select("*")
        .eq("email_automation_enabled",true).eq("status","active").eq("is_template",false)
        .or(`start_date.is.null,start_date.lte.${now}`).or(`end_date.is.null,end_date.gt.${now}`)
        .order("email_automation_checked_at",{ascending:true,nullsFirst:true}).order("id").limit(20);
      if(error || !Array.isArray(surveys)) return fail("Não foi possível consultar os questionários agendados.",500);
      const employees = surveys.length ? await fetchRecipientEmployees(adminClient) : [];
      const quota = surveys.length ? await fetchSurveyQuota(usageKey) : null;
      let processed=0, sent=0, pending=0, failures=0;
      for(const survey of surveys) {
        if(Date.now()>=deadline) break;
        try {
          const kind=emailKind(survey);
          if(kind){
            const result=await processSurveyEmail({client:adminClient,survey,employees,kind,link:surveyLink,apiKey:resendApiKey,deadline,quota});
            sent+=result.sent; pending+=result.pending; failures+=result.errors.length;
          }
        } catch { failures++; }
        const {error: updateError}=await adminClient.from("surveys").update({email_automation_checked_at:new Date().toISOString()}).eq("id",survey.id);
        if(updateError) failures++;
        processed++;
      }
      return json({success:failures===0,processed,sent,pending,failures,quota_available:surveys.length===0?null:!!quota});
    }
    const { data: callerData, error: callerError } = await adminClient.auth.getUser(token!);
    if (callerError || !callerData?.user) return fail("Sessão inválida. Inicie sessão novamente.", 401);

    const { data: caller, error: permissionError } = await adminClient
      .from("employees")
      .select("id, role, employee_positions(position:positions(position_permissions(permission:permissions(key))))")
      .eq("auth_user_id", callerData.user.id)
      .maybeSingle();
    if (permissionError) return fail("Não foi possível validar as permissões.", 500);
    const access = caller as unknown as EmployeeAccess | null;
    const keys = getEmployeePermissions(access);
    const canManageAll = hasPermission(keys, "create_all_surveys");
    const canManageOwn = hasPermission(keys, "create_own_surveys");
    if (!access || (!canManageAll && !canManageOwn)) {
      return fail("Não tem permissão para enviar notificações.", 403);
    }

    let body;
    try { body = await req.json(); } catch { return fail("Pedido JSON inválido.", 400); }
    // Read-only quota preview; available only to authenticated survey managers.
    if (body?.action === "quota") {
      const quota = await fetchSurveyQuota(usageKey);
      if (!quota) return json(quotaPreview(null,null));
      const {data,error} = await adminClient.rpc("dubral_survey_quota_remaining",quotaArgs(quota));
      return json(quotaPreview(quota,error?null:data));
    }
    const surveyId = body?.survey_id;
    if (!(typeof surveyId === "string" && surveyId.trim()) &&
        !(typeof surveyId === "number" && Number.isSafeInteger(surveyId) && surveyId > 0)) {
      return fail("survey_id é obrigatório e deve ser válido.", 400);
    }

    const { data: survey, error: surveyError } = await adminClient
      .from("surveys").select("*").eq("id", surveyId).maybeSingle();
    if (surveyError) return fail("Não foi possível consultar o questionário.", 500);
    if (!survey) return fail("Questionário não encontrado.", 404);
    if (!canManageAll && (!survey.created_by_id || String(survey.created_by_id) !== String(access.id))) {
      return fail("Não tem permissão para notificar este questionário.", 403);
    }

    if (!isSurveyOpen(survey)) {
      return fail("O questionário não está disponível para respostas.", 409);
    }
    if (survey.notification_sent_at) {
      return json({ success: true, sent: 0, already_notified: true, message: "Notificação já registada." });
    }

    if (!survey.email_automation_enabled) {
      return fail("Envio automático não ativado para este questionário histórico.", 409);
    }
    let employees;
    try { employees = await fetchRecipientEmployees(adminClient); }
    catch { return fail("Não foi possível consultar os destinatários.", 500); }
    return json(await processSurveyEmail({client:adminClient,survey,employees,kind:"publication",link:surveyLink,apiKey:resendApiKey,quota:await fetchSurveyQuota(usageKey)}));
  } catch {
    return fail("Erro inesperado ao enviar notificações.", 500);
  }
});
