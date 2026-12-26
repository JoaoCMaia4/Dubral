import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: Record<string, unknown>, status: number) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" },
});
const fail = (error: string, status: number) => json({ error }, status);

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("Método não permitido.", 405);
  try {
    const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get("Authorization") || "")?.[1];
    if (!token) return fail("Sessão inválida. Inicie sessão novamente.", 401);
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SERVICE_ROLE_KEY");
    if (!url || !key) return fail("Configuração do servidor incompleta.", 500);
    const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: auth, error: authError } = await client.auth.getUser(token);
    if (authError || !auth?.user) return fail("Sessão inválida. Inicie sessão novamente.", 401);
    let body;
    try { body = await req.json(); } catch { return fail("Pedido JSON inválido.", 400); }
    const id = body?.employee_id;
    if (!((typeof id === "string" && id.trim() && id.length <= 128) ||
          (typeof id === "number" && Number.isSafeInteger(id) && id > 0))) {
      return fail("Identificador do funcionário inválido.", 400);
    }
    // The service-only RPC rechecks the caller's admin role inside the transaction.
    // Never use a caller ID, account ID or role supplied by the browser.
    const { data, error } = await client.rpc("dubral_delete_employee", {
      p_employee_id: String(id).trim(), p_caller_auth_id: auth.user.id,
    });
    if (error) {
      if (error.code === "23503") return fail("Existem registos associados ao funcionário. A eliminação foi impedida.", 409);
      if (["55P03", "40P01", "40001"].includes(error.code)) return fail("Os dados estão a ser utilizados. Tente novamente.", 409);
      return fail("Não foi possível confirmar a eliminação. Atualize a lista antes de tentar novamente.", 500);
    }
    switch (data?.status) {
      case "forbidden": return fail("Só os administradores podem apagar funcionários.", 403);
      case "not_found": return fail("Funcionário não encontrado.", 404);
      case "self_delete": return fail("Não pode apagar a sua própria conta.", 409);
      case "shared_account": return fail("A conta de login está associada a outro funcionário. Reveja os registos.", 409);
      case "has_history": return fail("O funcionário tem respostas, questionários ou atribuições associadas. A eliminação foi impedida para preservar o histórico.", 409);
      case "deleted":
        if (data.employee_deleted !== true) break;
        return json({ success: true, employee_deleted: true, auth_deleted: data.auth_deleted === true }, 200);
    }
    return fail("Não foi possível confirmar a eliminação. Atualize a lista.", 500);
  } catch {
    return fail("Não foi possível confirmar a eliminação. Atualize a lista antes de tentar novamente.", 500);
  }
});
