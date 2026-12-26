import { catalogQuery } from "@/lib/data-queries";
import { invalidateResponseViews } from "@/lib/response-cache";
import { findEmployeeByNumber, positionIds, saveManualResponse } from "@/lib/manual-response";
import { fetchRecipientEmployees } from "@/lib/survey-targeting";
import { validateResponse } from "@/lib/survey-response";
import { AccessDenied } from "@/components/RouteAccess";
import { scaleValues } from "@/lib/survey-builder";
import React, { useEffect, useState, useRef } from "react";
import { useParams, useNavigate, useOutletContext } from "react-router-dom";
import { supabase } from "@/lib/supabaseClient";
import {
  useQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";

import {
  Card,
  CardContent,
} from "@/components/ui/card";

import {
  Input,
} from "@/components/ui/input";

import {
  Textarea,
} from "@/components/ui/textarea";

import {
  Button,
} from "@/components/ui/button";

import {
  Label,
} from "@/components/ui/label";

import {
  RadioGroup,
  RadioGroupItem,
} from "@/components/ui/radio-group";

import {
  Checkbox,
} from "@/components/ui/checkbox";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import {
  ArrowLeft,
  Loader2,
  Send,
  Clock,
} from "lucide-react";

import { toast } from "sonner";
import { format } from "date-fns";
import { pt } from "date-fns/locale";

export default function ManualSurveyResponse() {
  const { id, responseId } = useParams();
  const navigate = useNavigate();
  const { employee: actor } = useOutletContext();
  const queryClient = useQueryClient();
  const submitting = useRef(false);
  const initialized = useRef(null);

  const [employeeNumber, setEmployeeNumber] = useState("");
  const [positionId, setPositionId] = useState("");

  const [answers, setAnswers] = useState({});

  const { data: survey, isLoading, isError: surveyError, refetch: refetchSurvey } = useQuery({
    queryKey: ["survey", id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("surveys")
        .select("*")
        .eq("id", id)
        .single();

      if (error) throw error;

      return data;
    },
  });

  const { data: existingResponse, isPending: existingPending, isError: existingError, refetch: refetchExisting } = useQuery({
    queryKey: ["manualResponse", id, responseId],
    enabled: !!responseId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("manual_survey_responses")
        .select("*")
        .eq("id", responseId)
        .eq("survey_id", id)
        .single();

      if (error) throw error;

      return data;
    },
  });

  const { data: employees = [], isPending: employeesPending, isError: employeesError, refetch: refetchEmployees } = useQuery({
    queryKey: ["employees", "survey-recipients"],
    queryFn: () => fetchRecipientEmployees(supabase),
  });
  useEffect(() => {
    if (!existingResponse || employeesPending || employeesError || initialized.current === existingResponse.id) return;
    initialized.current = existingResponse.id;
    const linked = employees.find(e => existingResponse.linked_employee_id != null && String(e.id) === String(existingResponse.linked_employee_id));
    setEmployeeNumber(String(linked?.employee_number ?? existingResponse.employee_number ?? ""));
    setPositionId(existingResponse.position_id == null ? "" : String(existingResponse.position_id));
    setAnswers(existingResponse.answers || {});
  }, [existingResponse, employees, employeesPending, employeesError]);
  const selectedEmployee = findEmployeeByNumber(employees, employeeNumber);
  const isLinkedEdit = existingResponse?.linked_employee_id != null;
  const employeeName = isLinkedEdit ? existingResponse.employee_name ?? "" : selectedEmployee?.full_name ?? "";
  const sectorValue = isLinkedEdit ? existingResponse.sector_id : selectedEmployee?.sector_id;
  const sectorId = sectorValue == null ? "" : String(sectorValue);
  const allowedPositions = isLinkedEdit ? [String(existingResponse.position_id ?? "")] : positionIds(selectedEmployee).map(String);

  const { data: sectors = [], isPending: sectorsPending, isError: sectorsError, refetch: refetchSectors } = useQuery({
    ...catalogQuery(supabase, "sectors"),
  });

  const { data: positions = [], isPending: positionsPending, isError: positionsError, refetch: refetchPositions } = useQuery({
    ...catalogQuery(supabase, "positions"),
  });

  const setAnswer = (questionId, value) => {
    setAnswers((prev) => ({
      ...prev,
      [questionId]: value,
    }));
  };

  const toggleCheckbox = (questionId, option) => {
    const current = answers[questionId] || [];

    setAnswer(
      questionId,
      current.includes(option)
        ? current.filter((item) => item !== option)
        : [...current, option]
    );
  };

  const validation = validateResponse(survey?.questions, answers);
  const submitMutation = useMutation({
    mutationFn: payload => saveManualResponse(supabase, payload),
    onSuccess: () => {
      invalidateResponseViews(queryClient, id);
      toast.success("Resposta registada com sucesso.");
      navigate(`/surveys/${id}/results`);
    },
    onError: err => toast.error(err.message || "Não foi possível guardar a resposta."),
    onSettled: () => { submitting.current = false; },
  });
  const canSubmit = !!selectedEmployee && validation.valid && (isLinkedEdit || !positionId || allowedPositions.includes(positionId)) && (!responseId || initialized.current === existingResponse?.id);
  const submit = () => {
    if (submitting.current || !canSubmit) return;
    submitting.current = true;
    submitMutation.mutate({ surveyId:id, responseId, employeeNumber, linkedEmployeeId:selectedEmployee.id, positionId, answers, authUserId:actor?.auth_user_id });
  };
  if (surveyError) return <AccessDenied failed onRetry={refetchSurvey} />;
  if (responseId && existingError) return <AccessDenied failed onRetry={refetchExisting} />;
  if (employeesError) return <AccessDenied failed onRetry={refetchEmployees} />;
  if (sectorsError) return <AccessDenied failed onRetry={refetchSectors} />;
  if (positionsError) return <AccessDenied failed onRetry={refetchPositions} />;
  if (isLoading || employeesPending || sectorsPending || positionsPending || (responseId && existingPending)) return <div className="flex justify-center py-20"><Loader2 className="w-6 h-6 animate-spin" /></div>;
  if (!survey || (responseId && !existingResponse)) return <AccessDenied />;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <Button
        variant="ghost"
        onClick={() => navigate(`/surveys/${id}/results`)}
      >
        <ArrowLeft className="w-4 h-4 mr-2" />
        Voltar
      </Button>

      <Card className="border-t-4 border-t-primary">
        <CardContent className="p-6">

          <h1 className="text-2xl font-bold">
            {responseId ? "Editar resposta manual" : "Inserir resposta manual"}
          </h1>

          <p className="text-muted-foreground mt-2">
            Esta resposta será registada em nome de um funcionário que respondeu em papel.
          </p>

          {survey.description && (
            <p className="text-muted-foreground mt-4 whitespace-pre-line leading-relaxed">
              {survey.description}
            </p>
          )}

          {survey.end_date && (
            <p className="text-sm font-medium text-amber-600 mt-4 flex items-center gap-2">
              <Clock className="w-4 h-4" />
              Termina em{" "}
              {format(
                new Date(survey.end_date),
                "d 'de' MMMM yyyy 'às' HH:mm",
                { locale: pt }
              )}
            </p>
          )}

          <p className="text-xs text-destructive mt-4">
            * Campos obrigatórios
          </p>

        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-6 space-y-5">

          {isLinkedEdit && <p className="text-sm text-muted-foreground">Os dados históricos de identificação, setor e cargo são preservados nesta edição.</p>}
          {responseId && !isLinkedEdit && <p className="text-sm text-amber-600">Resposta histórica sem associação confirmada. Verifique o número antes de guardar.</p>}
          <div className="grid md:grid-cols-2 gap-5">

            <div>
              <Label>Número *</Label>

              <Input
                value={employeeNumber}
                disabled={existingResponse?.linked_employee_id != null || submitMutation.isPending}
                onChange={(e) => { setEmployeeNumber(e.target.value); setPositionId(""); }}
              />
              {employeeNumber.trim() && !selectedEmployee && <p className="text-xs text-destructive mt-1">Número inexistente ou ambíguo.</p>}
            </div>

            <div>
              <Label>Nome *</Label>

              <Input
                value={employeeName}
                readOnly
              />
            </div>

          </div>

          <div className="grid md:grid-cols-2 gap-5">

            <div>

              <Label>Setor</Label>

              <Select
                value={sectorId}
                disabled
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecionar setor" />
                </SelectTrigger>

                <SelectContent>
                  {sectors.map((sector) => (
                    <SelectItem
                      key={sector.id}
                      value={String(sector.id)}
                    >
                      {sector.name}
                    </SelectItem>
                  ))}
                </SelectContent>

              </Select>

            </div>

            <div>

              <Label>Cargo</Label>

              <Select
                value={positionId || "__none"}
                onValueChange={value => setPositionId(value === "__none" ? "" : value)}
                disabled={isLinkedEdit || !selectedEmployee || submitMutation.isPending}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecionar cargo" />
                </SelectTrigger>

                <SelectContent>
                  <SelectItem value="__none">Sem cargo indicado</SelectItem>
                  {positions.filter(position => allowedPositions.includes(String(position.id))).map((position) => (
                    <SelectItem
                      key={position.id}
                      value={String(position.id)}
                    >
                      {position.name}
                    </SelectItem>
                  ))}
                </SelectContent>

              </Select>

            </div>

          </div>

        </CardContent>
      </Card>
      {survey.questions?.map((question, index) => (
        <Card key={question.id}>
          <CardContent className="p-6 space-y-3">

            <div>

              <Label className="text-base font-medium">
                {index + 1}. {question.title}

                {question.required && (
                  <span className="text-destructive ml-1">*</span>
                )}
              </Label>

              {question.description && (
                <p className="text-sm text-muted-foreground mt-2 whitespace-pre-line leading-relaxed">
                  {question.description}
                </p>
              )}

            </div>

            {question.type === "short_text" && (
              <Input
                value={answers[question.id] || ""}
                onChange={(e) =>
                  setAnswer(question.id, e.target.value)
                }
                placeholder="A sua resposta"
              />
            )}

            {question.type === "long_text" && (
              <Textarea
                value={answers[question.id] || ""}
                onChange={(e) =>
                  setAnswer(question.id, e.target.value)
                }
                placeholder="A sua resposta"
                rows={4}
              />
            )}

            {question.type === "multiple_choice" && (
              <div>

                <RadioGroup
                  value={answers[question.id] || ""}
                  onValueChange={(value) =>
                    setAnswer(question.id, value)
                  }
                >

                  {question.options?.map((option, optionIndex) => (

                    <div
                      key={optionIndex}
                      className="flex items-center gap-3 py-1"
                    >

                      <RadioGroupItem
                        value={option}
                        id={`${question.id}_${optionIndex}`}
                      />

                      <Label
                        htmlFor={`${question.id}_${optionIndex}`}
                        className="cursor-pointer"
                      >
                        {option}
                      </Label>

                    </div>

                  ))}

                </RadioGroup>

                {answers[question.id] && (
                  <button
                    type="button"
                    onClick={() =>
                      setAnswer(question.id, "")
                    }
                    className="mt-2 text-xs text-muted-foreground hover:text-destructive underline underline-offset-2 transition-colors"
                  >
                    Limpar seleção
                  </button>
                )}

              </div>
            )}

            {question.type === "checkbox" && (
              <div className="space-y-2">

                {question.options?.map((option, optionIndex) => (

                  <label
                    key={optionIndex}
                    className="flex items-center gap-3 py-1 cursor-pointer"
                  >

                    <Checkbox
                      checked={
                        (answers[question.id] || []).includes(option)
                      }
                      onCheckedChange={() =>
                        toggleCheckbox(question.id, option)
                      }
                    />

                    <span className="text-sm">
                      {option}
                    </span>

                  </label>

                ))}

              </div>
            )}

            {question.type === "dropdown" && (
              <Select
                value={answers[question.id] || ""}
                onValueChange={(value) =>
                  setAnswer(question.id, value)
                }
              >

                <SelectTrigger>
                  <SelectValue placeholder="Selecionar..." />
                </SelectTrigger>

                <SelectContent>

                  {question.options?.map((option, optionIndex) => (

                    <SelectItem
                      key={optionIndex}
                      value={option}
                    >
                      {option}
                    </SelectItem>

                  ))}

                </SelectContent>

              </Select>
            )}
            {question.type === "scale" && (
              <div className="flex items-center gap-2 flex-wrap">
                {scaleValues(question).length === 0 && <p className="text-sm text-destructive">Escala inválida. Contacte o gestor do questionário.</p>}
                {scaleValues(question).map((number) => (
                  <button
                    key={number}
                    type="button"
                    onClick={() =>
                      setAnswer(question.id, String(number))
                    }
                    className={`w-10 h-10 rounded-lg border text-sm font-medium transition-colors ${
                      answers[question.id] === String(number)
                        ? "bg-primary text-primary-foreground border-primary"
                        : "hover:bg-accent"
                    }`}
                  >
                    {number}
                  </button>
                ))}
              </div>
            )}

            {question.type === "yes_no" && (
              <RadioGroup
                value={answers[question.id] || ""}
                onValueChange={(value) =>
                  setAnswer(question.id, value)
                }
              >
                <div className="flex items-center gap-3 py-1">
                  <RadioGroupItem
                    value="Sim"
                    id={`${question.id}_yes`}
                  />
                  <Label htmlFor={`${question.id}_yes`}>
                    Sim
                  </Label>
                </div>

                <div className="flex items-center gap-3 py-1">
                  <RadioGroupItem
                    value="Não"
                    id={`${question.id}_no`}
                  />
                  <Label htmlFor={`${question.id}_no`}>
                    Não
                  </Label>
                </div>
              </RadioGroup>
            )}

            {question.type === "date" && (
              <Input
                type="date"
                value={answers[question.id] || ""}
                onChange={(e) =>
                  setAnswer(question.id, e.target.value)
                }
              />
            )}

            {question.type === "time" && (
              <Input
                type="time"
                value={answers[question.id] || ""}
                onChange={(e) =>
                  setAnswer(question.id, e.target.value)
                }
              />
            )}

            {validation.errors[question.id] && <p className="text-xs text-destructive">{validation.errors[question.id]}</p>}
          </CardContent>
        </Card>
      ))}
            <div className="flex justify-between items-center pb-8">

        <p className="text-xs text-muted-foreground">
          {responseId
            ? "Está a editar uma resposta manual."
            : "Esta resposta será registada manualmente."}
        </p>

        <Button
          onClick={submit}
          disabled={
            !canSubmit ||
            submitMutation.isPending
          }
          size="lg"
        >
          {submitMutation.isPending ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              A guardar...
            </>
          ) : (
            <>
              <Send className="w-4 h-4 mr-2" />
              {responseId ? "Guardar alterações" : "Guardar resposta"}
            </>
          )}
        </Button>

      </div>

    </div>
  );
}