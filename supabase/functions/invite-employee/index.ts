import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import { getEmployeePermissions, hasPermission } from "../_shared/permissions.js";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const jsonError = (error: string, status: number) =>
  new Response(JSON.stringify({ error }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const htmlEntities: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => htmlEntities[char]);

const generateTemporaryPassword = () => {
  return crypto.randomUUID() + "!Aa1";
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: corsHeaders,
    });
  }

  if (req.method !== "POST") return jsonError("Método não permitido.", 405);

  try {
    const authorization = req.headers.get("Authorization") || "";
    const token = /^Bearer\s+(\S+)$/i.exec(authorization)?.[1];
    if (!token) return jsonError("Sessão inválida. Inicie sessão novamente.", 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SERVICE_ROLE_KEY");
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    if (!supabaseUrl || !serviceRoleKey || !resendApiKey) {
      return jsonError("Configuração do servidor incompleta.", 500);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: callerData, error: callerError } = await adminClient.auth.getUser(token);
    if (callerError || !callerData?.user) {
      return jsonError("Sessão inválida. Inicie sessão novamente.", 401);
    }

    // Confirmar permissões a partir da base de dados, nunca do corpo do pedido.
    const { data: caller, error: permissionError } = await adminClient
      .from("employees")
      .select("id, role, employee_positions(position:positions(position_permissions(permission:permissions(key))))")
      .eq("auth_user_id", callerData.user.id)
      .maybeSingle();
    if (permissionError) return jsonError("Não foi possível validar as permissões.", 500);
    type EmployeeAccess = {
      role: string;
      employee_positions?: { position?: { position_permissions?: { permission?: { key?: string } }[] } }[];
    };
    const access = caller as unknown as EmployeeAccess | null;
    const keys = getEmployeePermissions(access);
    const isAdmin = hasPermission(keys, "total");
    if (!caller || !hasPermission(keys, "manage_employees")) {
      return jsonError("Não tem permissão para convidar funcionários.", 403);
    }

    let body;
    try { body = await req.json(); } catch { return jsonError("Pedido JSON inválido.", 400); }
    const { email, employee_id } = body || {};

    if (typeof email !== "string" || !email.trim() || !employee_id ||
        !["string", "number"].includes(typeof employee_id)) {
      return jsonError("Email e employee_id são obrigatórios.", 400);
    }
    const cleanEmail = email.trim().toLowerCase();
    const { data: employee, error: employeeLookupError } = await adminClient
      .from("employees")
      .select("id, email, full_name, role, auth_user_id")
      .eq("id", employee_id)
      .maybeSingle();
    if (employeeLookupError) return jsonError("Não foi possível validar o funcionário.", 500);
    if (!employee) return jsonError("Funcionário não encontrado.", 404);
    if (employee.role === "admin" && !isAdmin) {
      return jsonError("Só um administrador pode convidar outro administrador.", 403);
    }
    if (employee.email?.trim().toLowerCase() !== cleanEmail) {
      return jsonError("O email não corresponde ao funcionário registado.", 400);
    }
    if (employee.auth_user_id) return jsonError("O funcionário já tem uma conta associada.", 409);

    // Não aceitar destinos de recuperação fornecidos pelo navegador.
    let redirectTo: string;
    try {
      const url = new URL(Deno.env.get("APP_URL") || "");
      if (url.protocol !== "https:" || url.username || url.password) throw new Error("URL inválido");
      redirectTo = new URL("/reset-password", url.origin).href;
    } catch { return jsonError("APP_URL inválido na configuração do servidor.", 500); }
    const full_name = employee.full_name || "";

    const temporaryPassword = generateTemporaryPassword();

    const createResult = await adminClient.auth.admin.createUser({
      email: cleanEmail,
      password: temporaryPassword,
      email_confirm: true,
      user_metadata: {
        full_name: full_name || "",
        employee_id,
      },
    });

    if (createResult.error) {
      return new Response(
        JSON.stringify({
          error: createResult.error.message,
        }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    }

    const authUserId = createResult.data?.user?.id || null;

    if (!authUserId) {
      return new Response(
        JSON.stringify({
          error: "Utilizador Auth criado sem ID.",
        }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    }

    const { data: linkedEmployee, error: employeeError } = await adminClient
      .from("employees")
      .update({
        auth_user_id: authUserId,
      })
      .eq("id", employee_id)
      .eq("email", employee.email)
      .is("auth_user_id", null)
      .select("id")
      .maybeSingle();

    if (employeeError) {
      // Um erro de transporte pode ocorrer após uma escrita: não apagar uma conta
      // cujo estado de associação não foi confirmado.
      return jsonError("Não foi possível confirmar a associação da conta. Verifique o registo antes de repetir.", 500);
    }
    if (!linkedEmployee) {
      // A atualização não afetou registos; remover apenas a conta recém-criada.
      const { error: rollbackError } = await adminClient.auth.admin.deleteUser(authUserId);
      if (rollbackError) console.error("Falha na reversão da criação de conta.");
      return jsonError("Não foi possível associar a conta ao funcionário.", 409);
    }

    const resetResult = await adminClient.auth.admin.generateLink({
      type: "recovery",
      email: cleanEmail,
      options: {
        redirectTo,
      },
    });

    if (resetResult.error) {
      return new Response(
        JSON.stringify({
          error: resetResult.error.message,
        }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    }

    const actionLink = resetResult.data?.properties?.action_link;

    if (!actionLink) {
      return new Response(
        JSON.stringify({
          error: "Não foi possível gerar link para definir password.",
        }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    }

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Bem-vindo à DUBRAL</h2>

        <p>Olá ${escapeHtml(full_name)},</p>

        <p>A sua conta foi criada na plataforma DUBRAL.</p>

        <p>Para definir a sua password e entrar na plataforma, clique no botão abaixo:</p>

        <p style="margin: 24px 0;">
          <a
            href="${escapeHtml(actionLink)}"
            style="background: #2563eb; color: white; padding: 12px 18px; border-radius: 8px; text-decoration: none; display: inline-block;"
          >
            Definir password
          </a>
        </p>

        <p>Se o botão não funcionar, copie e cole este link no navegador:</p>
        <p style="font-size: 12px; color: #555; word-break: break-all;">${escapeHtml(actionLink)}</p>

        <hr style="margin: 24px 0;" />

        <p style="font-size: 12px; color: #777;">
          Email automático enviado pela plataforma DUBRAL.
        </p>
      </div>
    `;

    const emailResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "DUBRAL <noreply@dubral.dedyn.io>",
        to: cleanEmail,
        subject: "Definir password - DUBRAL",
        html,
      }),
    });

    const emailResult = await emailResponse.json();

    if (!emailResponse.ok) {
      return new Response(
        JSON.stringify({
          error: emailResult?.message || "Erro ao enviar email pelo Resend.",
        }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        auth_user_id: authUserId,
        email_sent: true,
      }),
      {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({
        error: "Erro inesperado ao processar o convite.",
      }),
      {
        status: 500,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      }
    );
  }
});