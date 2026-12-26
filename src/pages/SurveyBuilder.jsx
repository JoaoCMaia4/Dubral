import { catalogQuery } from "@/lib/data-queries";
import { includesId, toggleTargetId, fetchRecipientEmployees } from "@/lib/survey-targeting";
import React, { useState, useRef } from "react";
import { useNavigate, useParams, useOutletContext } from "react-router-dom";
import { supabase } from "@/lib/supabaseClient";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Plus, Save, Send, ArrowLeft, Loader2, Info } from "lucide-react";
import { toast } from "sonner";
import { countNotificationRecipients, publicationEstimate } from "@/lib/email-publication";
import QuestionEditor from "@/components/surveys/QuestionEditor";
import { buildSurveyPayload, moveQuestion, questionStructureLocked, toDatetimeLocalValue } from "@/lib/survey-builder";

export default function SurveyBuilder() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: existingSurvey, isPending, isError, refetch } = useQuery({
    queryKey: ["survey", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("surveys").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!id,
  });
  if (id && !existingSurvey && isPending) return <div className="py-12 text-center"><Loader2 className="inline w-6 h-6 animate-spin" /> A carregar questionário...</div>;
  if (id && !existingSurvey) return <div className="space-y-3 py-8"><p>{isError ? "Não foi possível carregar o questionário." : "Questionário não encontrado."}</p><Button variant="outline" onClick={() => navigate("/surveys")}>Voltar</Button>{isError && <Button onClick={() => refetch()}>Tentar novamente</Button>}</div>;
  return <SurveyEditor key={id || "new"} id={id} initialSurvey={existingSurvey} />;
}

function SurveyEditor({ id, initialSurvey }) {
  const navigate = useNavigate();
  const { employee } = useOutletContext();
  const queryClient = useQueryClient();
  const isEdit = !!id;
  // Snapshot once: a background refetch must not erase unsaved edits.
  const [existingSurvey] = useState(initialSurvey ?? null);
  const structureLocked = questionStructureLocked(existingSurvey);
  const submitting = useRef(false);
  const questionSequence = useRef(0);
  const [form, setForm] = useState(() => ({
    title: existingSurvey?.title || "",
    description: existingSurvey?.description || "",
    questions: existingSurvey?.questions || [],
    target_type: existingSurvey ? existingSurvey.target_type ?? "" : "all",
    target_sector_ids: existingSurvey?.target_sector_ids || [],
    target_position_ids: existingSurvey?.target_position_ids || [],
    target_user_ids: existingSurvey?.target_user_ids || [],
    start_date: toDatetimeLocalValue(existingSurvey?.start_date),
    end_date: toDatetimeLocalValue(existingSurvey?.end_date),
    is_template: existingSurvey?.is_template || false,
  }));

  const { data: sectors = [] } = useQuery({
    ...catalogQuery(supabase, "sectors"),
  });

  const { data: positions = [] } = useQuery(catalogQuery(supabase, "positions"));

  const { data: users = [], isPending: recipientsPending, isError: recipientsError } = useQuery({
    queryKey: ["employees", "survey-recipients"],
    queryFn: () => fetchRecipientEmployees(supabase),
    select: employees => [...employees].sort((a, b) => String(a.employee_number ?? "").localeCompare(String(b.employee_number ?? ""), "pt", { numeric: true })),
  });

  const canPublish = (!existingSurvey || existingSurvey.status === "draft") && !form.is_template;
  const quotaQuery = useQuery({
    queryKey: ["survey-email-quota", employee?.id],
    queryFn: async () => {
      const {data,error} = await supabase.functions.invoke("send-survey-notification", {body:{action:"quota"}});
      if(error) throw error;
      return data;
    },
    enabled: canPublish,
    staleTime: 30000,
    refetchInterval: 60000,
    retry: false,
  });
  const recipientCount = countNotificationRecipients(users,form);
  const estimate = !recipientsPending && !recipientsError ? publicationEstimate(quotaQuery.data,recipientCount,{startDate:form.start_date,endDate:form.end_date}) : null;
  const formatSendTime = value => new Intl.DateTimeFormat("pt-PT",{dateStyle:"short",timeStyle:"short",timeZone:"Europe/Lisbon"}).format(value);

  const saveMutation = useMutation({
    mutationFn: async ({ data, status }) => {
      const payload = buildSurveyPayload(data, status, existingSurvey);

      let savedSurvey = null;

      if (isEdit) {
        const { data: updatedSurvey, error } = await supabase
          .from("surveys")
          .update(payload)
          .eq("id", id)
          .eq("status", existingSurvey.status)
          .select()
          .single();

        if (error) throw error;

        savedSurvey = updatedSurvey;
      } else {
        const { data: createdSurvey, error } = await supabase
          .from("surveys")
          .insert({ ...payload, created_by_id: employee?.id || null })
          .select()
          .single();

        if (error) throw error;

        savedSurvey = createdSurvey;
      }

      // Só envia o email já se o questionário já estiver ativo (sem data de
      // início ou com data de início no passado). O Cron do servidor processa
      // envios agendados e pendentes quando estiver configurado.
      const startsNow =
        !payload.start_date || new Date(payload.start_date) <= new Date();
      const alreadyNotified = !!savedSurvey?.notification_sent_at;
      const publishing = !existingSurvey || existingSurvey.status === "draft";
      const hasEnded = payload.end_date && Date.parse(payload.end_date) <= Date.now();

      // Ativo, mas com início futuro: não enviar imediatamente.
      if (publishing && status === "active" && savedSurvey?.id && !startsNow) {
        return {
          savedSurvey,
          emailStatus: "scheduled",
        };
      }

      if (
        status === "active" &&
        savedSurvey?.id &&
        startsNow &&
        publishing &&
        !hasEnded &&
        !alreadyNotified
      ) {
        let emailData, emailError;
        try {
          ({ data: emailData, error: emailError } = await supabase.functions.invoke("send-survey-notification", {
            body: { survey_id: savedSurvey.id },
          }));
        } catch (error) {
          // The survey already exists. Do not retry its insertion because email failed.
          emailError = error;
        }

        if (emailError) {
          return {
            savedSurvey,
            emailStatus: "error",
            emailError,
          };
        }

        if (emailData?.error) {
          return {
            savedSurvey,
            emailStatus: "error",
            emailError: emailData.error,
          };
        }

        if (emailData?.errors?.length > 0 || emailData?.pending > 0) {
          return {
            savedSurvey,
            emailStatus: "partial",
            emailData,
          };
        }

        return {
          savedSurvey,
          emailStatus: "sent",
          emailData,
        };
      }

      return {
        savedSurvey,
        emailStatus: "not_sent",
      };
    },

    onSuccess: (result, variables) => {
      queryClient.invalidateQueries({ queryKey: ["surveys"] });
      queryClient.invalidateQueries({ queryKey: ["survey", id] });
      queryClient.invalidateQueries({ queryKey: ["survey-email-quota"] });

      if (variables.status === "active" && (!existingSurvey || existingSurvey.status === "draft")) {
        if (result?.emailStatus === "scheduled") {
          toast.success(
            "Questionário agendado. O envio será processado pelo agendamento do servidor, se ativo."
          );
        } else if (result?.emailStatus === "sent") {
          toast.success(
            `Questionário publicado. Emails aceites: ${
              (result.emailData?.sent || 0) + (result.emailData?.already_sent || 0)
            }/${result.emailData?.total || 0}.`
          );
        } else if (result?.emailStatus === "partial") {
          toast.warning(
            `Questionário publicado. Emails aceites: ${(result.emailData?.sent || 0) + (result.emailData?.already_sent || 0)}/${result.emailData?.total || 0}. Em espera automática: ${result.emailData?.pending || 0}. Falhas a rever: ${result.emailData?.errors?.length || 0}.`
          );
        } else if (result?.emailStatus === "error") {
          toast.warning(
            "Questionário publicado, mas não foi possível confirmar os emails. O servidor continuará a processar os pendentes se o agendamento estiver ativo."
          );
        } else {
          toast.success("Questionário publicado.");
        }
      } else {
        toast.success(isEdit ? "Questionário atualizado." : "Questionário criado.");
      }

      navigate("/surveys");
    },

    onError: (err) => {
      toast.error(err.message || "Erro ao guardar questionário.");
    },
    onSettled: () => { submitting.current = false; },
  });

  const addQuestion = () => {
    if (structureLocked) return;
    const newQuestion = {
      id: `q_${globalThis.crypto?.randomUUID?.() || `${Date.now()}_${++questionSequence.current}`}`,
      type: "short_text", title: "", required: false, options: [], min_value: 1, max_value: 5,
    };
    setForm(previous => ({ ...previous, questions: [...previous.questions, newQuestion] }));
  };

  const updateQuestion = (index, question) => {
    setForm(previous => ({ ...previous, questions: previous.questions.map((q, i) => i === index ? question : q) }));
  };

  const removeQuestion = (index) => {
    if (structureLocked) return;
    setForm(previous => ({ ...previous, questions: previous.questions.filter((_, i) => i !== index) }));
  };

  const reorderQuestion = (from, to) => {
    setForm(previous => ({ ...previous, questions: moveQuestion(previous.questions, from, to) }));
  };

  const handleSave = (status) => {
    if (submitting.current) return;
    try {
      buildSurveyPayload(form, status, existingSurvey);
    } catch (error) {
      toast.error(error.message);
      return;
    }
    submitting.current = true;
    saveMutation.mutate({ data: form, status });
  };

  const toggleTargetSector = (sectorId) => {
    const current = form.target_sector_ids || [];

    setForm({
      ...form,
      target_sector_ids: toggleTargetId(current, sectorId),
    });
  };

  const toggleTargetPosition = (positionId) => {
    const current = form.target_position_ids || [];

    setForm({
      ...form,
      target_position_ids: toggleTargetId(current, positionId),
    });
  };

  const toggleTargetUser = (userId) => {
    const current = form.target_user_ids || [];

    setForm({
      ...form,
      target_user_ids: toggleTargetId(current, userId),
    });
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => navigate("/surveys")} disabled={saveMutation.isPending}>
          <ArrowLeft className="w-5 h-5" />
        </Button>

        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {isEdit ? "Editar Questionário" : "Novo Questionário"}
          </h1>
        </div>
      </div>

      {structureLocked && <p className="text-sm text-muted-foreground border rounded-lg p-3">Questionário já publicado ou com respostas: pode corrigir o texto e reorganizar as perguntas. Para alterar tipos, opções, escalas ou adicionar/remover perguntas, duplique o questionário.</p>}
      <fieldset disabled={saveMutation.isPending} className="space-y-6">
      <Card>
        <CardContent className="p-6 space-y-4">
          <Input
            value={form.title}
            onChange={(event) =>
              setForm({
                ...form,
                title: event.target.value,
              })
            }
            placeholder="Título do questionário"
            className="text-xl font-semibold h-14 border-0 border-b rounded-none focus-visible:ring-0 px-0"
          />

          <Textarea
            value={form.description}
            onChange={(event) =>
              setForm({
                ...form,
                description: event.target.value,
              })
            }
            placeholder="Descrição (opcional)"
            rows={2}
            className="border-0 border-b rounded-none focus-visible:ring-0 px-0 resize-none"
          />
        </CardContent>
      </Card>

      <div className="space-y-3">
        {form.questions.map((question, index) => (
          <QuestionEditor
            key={question.id}
            question={question}
            index={index}
            onChange={(updatedQuestion) =>
              updateQuestion(index, updatedQuestion)
            }
            onRemove={() => removeQuestion(index)}
            structureLocked={structureLocked}
            onMoveUp={index > 0 ? () => reorderQuestion(index, index - 1) : undefined}
            onMoveDown={index < form.questions.length - 1 ? () => reorderQuestion(index, index + 1) : undefined}
          />
        ))}
      </div>

      <Button
        variant="outline"
        onClick={addQuestion}
        disabled={structureLocked}
        className="w-full h-12 border-dashed"
      >
        <Plus className="w-5 h-5 mr-2" />
        Adicionar Pergunta
      </Button>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Configurações</CardTitle>
        </CardHeader>

        <CardContent className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Data/Hora de Início</Label>
              <Input
                type="datetime-local"
                value={form.start_date || ""}
                onChange={(event) =>
                  setForm({
                    ...form,
                    start_date: event.target.value,
                  })
                }
              />
            </div>

            <div className="space-y-2">
              <Label>Data/Hora de Fim</Label>
              <Input
                type="datetime-local"
                value={form.end_date || ""}
                onChange={(event) =>
                  setForm({
                    ...form,
                    end_date: event.target.value,
                  })
                }
              />
            </div>
          </div>

          <div className="space-y-3">
            <Label>Destinatários</Label>

            <Select
              value={form.target_type}
              onValueChange={(value) =>
                setForm({
                  ...form,
                  target_type: value,
                  target_sector_ids: [],
                  target_position_ids: [],
                  target_user_ids: [],
                })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>

              <SelectContent>
                <SelectItem value="all">Todos os funcionários</SelectItem>
                <SelectItem value="sector">Setor específico</SelectItem>
                <SelectItem value="position">Cargo específico</SelectItem>
                <SelectItem value="specific">Funcionários específicos</SelectItem>
              </SelectContent>
            </Select>

            {form.target_type === "sector" && (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2 max-h-40 overflow-y-auto border rounded-lg p-3">
                {sectors.map((sector) => (
                  <label
                    key={sector.id}
                    className="flex items-center gap-2 text-sm cursor-pointer"
                  >
                    <Checkbox
                      checked={includesId(form.target_sector_ids, sector.id)}
                      onCheckedChange={() => toggleTargetSector(sector.id)}
                    />
                    {sector.name}
                  </label>
                ))}
              </div>
            )}

            {form.target_type === "position" && (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2 max-h-40 overflow-y-auto border rounded-lg p-3">
                {positions.map((position) => (
                  <label
                    key={position.id}
                    className="flex items-center gap-2 text-sm cursor-pointer"
                  >
                    <Checkbox
                      checked={includesId(form.target_position_ids, position.id)}
                      onCheckedChange={() => toggleTargetPosition(position.id)}
                    />
                    {position.name}
                  </label>
                ))}
              </div>
            )}

            {form.target_type === "specific" && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-48 overflow-y-auto border rounded-lg p-3">
                {users.map((selectedEmployee) => (
                  <label
                    key={selectedEmployee.id}
                    className="flex items-center gap-2 text-sm cursor-pointer"
                  >
                    <Checkbox
                      checked={includesId(form.target_user_ids, selectedEmployee.id)}
                      onCheckedChange={() => toggleTargetUser(selectedEmployee.id)}
                    />
                    {selectedEmployee.full_name || selectedEmployee.email}
                  </label>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      </fieldset>
      {canPublish && <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-slate-800 grid gap-3 sm:grid-cols-[1fr_auto]" role="status" aria-live="polite">
        <div className="space-y-1">
          <p className="font-medium flex items-center gap-2"><Info className="h-4 w-4 text-amber-700" /> Envio automático de emails</p>
          <p className="text-sm">O questionário fica disponível na data escolhida. O servidor envia as notificações em lotes e continua automaticamente quando houver quota, reservando 20 emails para operações essenciais.</p>
          {recipientsPending || recipientsError ? <p className="text-sm">A estimativa depende da lista de destinatários.</p> : estimate && !estimate.future ? <>
            <p className="text-sm font-medium">{recipientCount} destinatários com email · até {estimate.today} neste período · {estimate.pending} em espera (estimativa).</p>
            {estimate.pending>0 && <p className="text-sm">Próxima renovação relevante: {formatSendTime(estimate.next)}. Os pendentes serão processados sem intervenção manual.</p>}
            {estimate.expiresBeforeNext && <p className="text-sm font-medium text-amber-900">Atenção: o questionário termina antes da próxima renovação. Alguns destinatários podem não ser notificados; considere prolongar o prazo.</p>}
          </> : <p className="text-sm">{estimate?.future ? "Publicação agendada: a capacidade será calculada quando o questionário abrir." : quotaQuery.isFetching ? "A consultar a capacidade atual..." : "Quota indisponível neste momento. O servidor aguardará até conseguir confirmar a capacidade."}</p>}
        </div>
        <div className="sm:border-l sm:border-amber-200 sm:pl-4 text-sm sm:max-w-60">
          <p className="font-medium">Melhor horário sugerido</p>
          <p className="mt-1 font-semibold">{estimate && !estimate.future ? estimate.suggested<=Date.now()+60000 ? "Publicar agora" : formatSendTime(estimate.suggested) : "Sem estimativa"}</p>
          <p className="mt-1 text-slate-600">{estimate && !estimate.future && estimate.suggested>Date.now()+60000 ? "Sugestão opcional para aproximar os envios da renovação da quota (hora de Portugal continental)." : "Não precisa de voltar para enviar os restantes. A disponibilidade pode variar com outros envios."}</p>
        </div>
      </div>}
      <div className="flex flex-col sm:flex-row gap-3 justify-end pb-8">
        {existingSurvey && existingSurvey.status !== "draft" ? (
          <Button onClick={() => handleSave(existingSurvey.status)} disabled={saveMutation.isPending}>
            {saveMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            <Save className="w-4 h-4 mr-2" /> Guardar Alterações
          </Button>
        ) : <>
          <Button variant="outline" onClick={() => handleSave("draft")} disabled={saveMutation.isPending}>
            {saveMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            <Save className="w-4 h-4 mr-2" /> Guardar Rascunho
          </Button>
          <Button onClick={() => handleSave("active")} disabled={!form.title || saveMutation.isPending}>
            {saveMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            <Send className="w-4 h-4 mr-2" /> Publicar
          </Button>
        </>}
      </div>
    </div>
  );
}
