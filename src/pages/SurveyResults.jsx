import { catalogQuery } from "@/lib/data-queries";
import { canExportSurvey, formatResponseTimestamp } from "@/lib/survey-export";
import { participation, questionStatistics } from "@/lib/report-statistics";
import { deleteSurveyResponse, invalidateResponseViews } from "@/lib/response-cache";
import { normalizeManualResponse, missingRecipients, fetchSurveyResponseRows } from "@/lib/manual-response";
import { getSurveyRecipients, fetchRecipientEmployees } from "@/lib/survey-targeting";
import { canViewSurveyResults, hasPermission } from "@/lib/permissions";
import React, { useState, useMemo } from "react";
import { useParams, useNavigate, useOutletContext } from "react-router-dom";
import { supabase } from "@/lib/supabaseClient";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  ArrowLeft,
  Download,
  BarChart3,
  Users,
  Loader2,
  Pencil,
  Trash2,
} from "lucide-react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, PieChart, Pie, Cell,
} from "recharts";
import ExportColumnsModal from "@/components/surveys/ExportColumnsModal";

const COLORS = [
  "hsl(225, 73%, 57%)",
  "hsl(173, 58%, 39%)",
  "hsl(43, 74%, 66%)",
  "hsl(12, 76%, 61%)",
  "hsl(280, 65%, 60%)",
  "hsl(340, 75%, 55%)",
];

export default function SurveyResults() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { employee, permissions } = useOutletContext();
  const canViewAllResponses = hasPermission(permissions, "view_responses");
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const queryClient = useQueryClient();

  const { data: survey, isLoading: isLoadingSurvey, isError: surveyError } = useQuery({
    queryKey: ["survey", id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("surveys")
        .select("*")
        .eq("id", id)
        .maybeSingle();

      if (error) throw error;
      return data;
    },
  });

  const { data: rawResponses = [], isLoading: isLoadingResponses, isError: responsesError } = useQuery({
    queryKey: ["surveyResponses", id],

    queryFn: async () => {
      const [normalResponses, manualResponses] = await Promise.all([
        fetchSurveyResponseRows(supabase, "survey_responses", id, `*, employee:employees(*, sector:sectors(*), employee_positions(position:positions(*)))`),
        fetchSurveyResponseRows(supabase, "manual_survey_responses", id, "*"),
      ]);
      const normal = normalResponses.map(r => ({...r,is_manual:false}));
      const manual = manualResponses.map(r => ({...r,is_manual:true}));
      return [...normal, ...manual];
    },
  });

  const { data: sectors = [], isPending: sectorsPending, isError: sectorsError } = useQuery({
    ...catalogQuery(supabase, "sectors")
  });

  const { data: positions = [], isPending: positionsPending, isError: positionsError } = useQuery({
    ...catalogQuery(supabase, "positions")
  });

  const { data: employees = [], isPending: employeesPending, isError: employeesError } = useQuery({
    queryKey: ["employees", "survey-recipients"],
    queryFn: () => fetchRecipientEmployees(supabase),
  });

  const responses = useMemo(() => rawResponses.map(r => r.is_manual ? normalizeManualResponse(r,sectors,positions) : r).sort((a,b) => String(a.employee?.employee_number ?? '').localeCompare(String(b.employee?.employee_number ?? ''), 'pt', {numeric:true})), [rawResponses,sectors,positions]);

  const deleteMutation = useMutation({
    mutationFn: response => deleteSurveyResponse(supabase, id, response),
    onSuccess: () => { invalidateResponseViews(queryClient, id); },

    onError: (error) => {
      alert(error.message);
      console.error(error);
    },
  });

  const visibleResponses = useMemo(() => {

    if (canViewSurveyResults(permissions, employee, survey)) return responses;
    if (!employee?.id) return [];
    return responses.filter((response) => response.employee_id === employee.id);
  }, [responses, permissions, survey, employee]);

  const missingEmployees = useMemo(() => {
    if (!survey) return [];

    const targetEmployees = getSurveyRecipients(employees, survey);

    return missingRecipients(targetEmployees, responses)
      .sort((a, b) =>
        Number(a.employee_number || 0) - Number(b.employee_number || 0)
      );
  }, [survey, employees, responses]);

  const getAnswerValue = (response, questionId) => {
    const value = response.answers?.[questionId];

    if (Array.isArray(value)) return value.join(", ");
    if (value === undefined || value === null || value === "") return "";
    return String(value);
  };

  const surveyParticipation = useMemo(() => participation(getSurveyRecipients(employees,survey),visibleResponses),[employees,survey,visibleResponses]);

  const canExport = canExportSurvey(permissions, employee, survey);

  if (surveyError || responsesError || employeesError || sectorsError || positionsError) return <p role="alert" className="text-destructive">Não foi possível carregar todos os dados dos resultados. Atualize a página.</p>;
  if (isLoadingSurvey || isLoadingResponses || employeesPending || sectorsPending || positionsPending) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!survey) return <p role="alert" className="text-destructive">Questionário não encontrado.</p>;

  return (
  <div className="max-w-5xl mx-auto space-y-6">
    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => navigate("/surveys")}
        >
          <ArrowLeft className="w-5 h-5" />
        </Button>

        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {survey.title}
          </h1>

          <p className="text-muted-foreground text-sm">
            {visibleResponses.length} resposta
            {visibleResponses.length !== 1 ? "s" : ""}
          </p>
        </div>
      </div>

      <div className="flex gap-2">
        {canViewAllResponses && (
          <Button
            onClick={() => navigate(`/surveys/${id}/manual-response`)}
          >
            <Users className="w-4 h-4 mr-2" />
            Inserir resposta
          </Button>
        )}

        {canExport && <Button
          variant="outline"
          onClick={() => setExportModalOpen(true)}
          disabled={visibleResponses.length === 0}
        >
          <Download className="w-4 h-4 mr-2" />
          Exportar Excel/CSV
        </Button>}
      </div>
    </div>

      {canViewSurveyResults(permissions, employee, survey) && <Card className="p-4 space-y-2">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div><p className="text-xs text-muted-foreground">Destinatários atuais</p><p className="text-xl font-bold">{surveyParticipation.eligible}</p></div>
          <div><p className="text-xs text-muted-foreground">Destinatários que responderam</p><p className="text-xl font-bold">{surveyParticipation.answered}</p></div>
          <div><p className="text-xs text-muted-foreground">Por responder</p><p className="text-xl font-bold">{surveyParticipation.pending}</p></div>
          <div><p className="text-xs text-muted-foreground">Participação</p><p className="text-xl font-bold">{surveyParticipation.rate === null ? "—" : `${surveyParticipation.rate.toLocaleString("pt-PT",{maximumFractionDigits:1})}%`}</p></div>
        </div>
        <p className="text-xs text-muted-foreground">As respostas manuais associadas contam para a participação. Respostas sem associação ou de funcionários fora dos destinatários atuais contam apenas para o total de registos.</p>
      </Card>}
      <Tabs defaultValue="summary">
        <TabsList>
          <TabsTrigger value="summary">
            <BarChart3 className="w-4 h-4 mr-1" />
            Resumo
          </TabsTrigger>

          <TabsTrigger value="individual">
            <Users className="w-4 h-4 mr-1" />
            Individual
          </TabsTrigger>

          <TabsTrigger value="missing">
            <Users className="w-4 h-4 mr-1" />
            Não responderam ({missingEmployees.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="summary" className="space-y-4 mt-4">
          {isLoadingResponses ? (
            <div className="text-center py-12">
              <Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" />
            </div>
          ) : (
            survey.questions?.map((question, index) => {
              const {data:chartData,answered} = questionStatistics(question,visibleResponses);
              const isChoiceBased = [
                "multiple_choice",
                "checkbox",
                "dropdown",
                "yes_no",
                "scale",
              ].includes(question.type);

              return (
                <Card key={question.id}>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">
                      {index + 1}. {question.title}
                      {question.required && (
                        <Badge variant="destructive" className="ml-2 text-[10px]">
                          Obrigatória
                        </Badge>
                      )}
                    </CardTitle>

                    <p className="text-xs text-muted-foreground">
                      {answered} de {visibleResponses.length} respostas preenchidas
                    </p>
                  </CardHeader>

                  <CardContent>
                    {isChoiceBased && chartData.length > 0 ? (
                      <div className={`grid grid-cols-1 gap-4 ${question.type === "checkbox" ? "" : "md:grid-cols-2"}`}>
                        <ResponsiveContainer width="100%" height={200}>
                          <BarChart data={chartData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                            <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                            <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                            <Tooltip formatter={(v,n,item)=>[`${v} (${item.payload.percent}% dos respondentes da pergunta)`, "Respostas"]} />
                            <Bar
                              dataKey="value"
                              fill="hsl(225, 73%, 57%)"
                              radius={[4, 4, 0, 0]}
                            />
                          </BarChart>
                        </ResponsiveContainer>

                        {question.type !== "checkbox" && <ResponsiveContainer width="100%" height={200}>
                          <PieChart>
                            <Pie
                              data={chartData.map(({ name, value }) => ({ name, value }))}
                              dataKey="value"
                              nameKey="name"
                              cx="50%"
                              cy="50%"
                              outerRadius={80}
                              label={({ name, percent }) =>
                                `${name} (${(percent * 100).toFixed(0)}%)`
                              }
                            >
                              {chartData.map((_, idx) => (
                                <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                              ))}
                            </Pie>
                            <Tooltip />
                          </PieChart>
                        </ResponsiveContainer>}
                        {question.type === "checkbox" && <p className="text-xs text-muted-foreground">Seleção múltipla: cada opção é contabilizada por respondente; a soma das percentagens pode ultrapassar 100%.</p>}
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-60 overflow-y-auto">
                        {visibleResponses.map((response) => {
                          const value = getAnswerValue(response, question.id);

                          if (!value) return null;

                          return (
                            <div key={`${response.is_manual ? "manual" : "digital"}-${response.id}`} className="p-3 bg-muted/50 rounded-lg text-sm">
                              {value}
                            </div>
                          );
                        })}

                        {answered === 0 && (
                          <p className="text-sm text-muted-foreground">
                            Ainda não existem respostas.
                          </p>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}
        </TabsContent>

        <TabsContent value="individual" className="mt-4">
          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-16">Nº</TableHead>
                    <TableHead>Nome Completo</TableHead>
                    <TableHead className="hidden md:table-cell">Email</TableHead>
                    <TableHead className="hidden lg:table-cell">Setor</TableHead>
                    <TableHead className="hidden lg:table-cell">Cargo(s)</TableHead>
                    <TableHead className="whitespace-nowrap">Data/Hora</TableHead>
                    <TableHead className="text-right">Ações</TableHead>

                    {survey.questions?.map((question) => (
                      <TableHead key={question.id} className="min-w-[150px]">
                        {question.title}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>

                <TableBody>
                  {visibleResponses.map((response) => {
                    const emp = response.employee;

                    const positionNames =
                      emp?.employee_positions
                        ?.map((ep) => ep.position?.name)
                        .filter(Boolean)
                        .join(", ") || "—";

                    return (
                      <TableRow key={`${response.is_manual ? "manual" : "digital"}-${response.id}`}>
                        <TableCell className="font-mono text-sm">
                          {emp?.employee_number || "—"}
                        </TableCell>

                        <TableCell className="font-medium whitespace-nowrap">
                          {emp?.full_name || "Anónimo"}
                          {response.is_manual && <Badge variant="outline" className="ml-2">{response.employee_id == null ? "Manual · por associar" : "Manual"}</Badge>}
                        </TableCell>

                        <TableCell className="hidden md:table-cell text-muted-foreground text-sm whitespace-nowrap">
                          {emp?.email || "—"}
                        </TableCell>

                        <TableCell className="hidden lg:table-cell text-sm">
                          {emp?.sector?.name || "—"}
                        </TableCell>

                        <TableCell className="hidden lg:table-cell text-sm">
                          {positionNames}
                        </TableCell>

                        <TableCell className="whitespace-nowrap text-xs">
                          {formatResponseTimestamp(response) || "—"}
                        </TableCell>

                        <TableCell className="text-right">
                          <div className="flex justify-end gap-2">

                            {response.is_manual && canViewAllResponses && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  navigate(`/surveys/${id}/manual-response/${response.id}?manual=true`)
                                }
                              >
                                <Pencil className="w-4 h-4 mr-2" />
                                Editar
                              </Button>
                            )}

                            <Button
                              variant="destructive"
                              size="sm"
                              onClick={() => {

                                if (
                                  !window.confirm("Pretende eliminar esta resposta?")
                                )
                                  return;

                                deleteMutation.mutate(response);
                              }}
                            >
                              <Trash2 className="w-4 h-4 mr-2" />
                              Eliminar
                            </Button>

                          </div>
                        </TableCell>

                        {survey.questions?.map((question) => (
                          <TableCell key={question.id} className="text-sm">
                            {getAnswerValue(response, question.id) || "—"}
                          </TableCell>
                        ))}
                      </TableRow>
                    );
                  })}

                  {visibleResponses.length === 0 && (
                    <TableRow>
                      <TableCell
                        colSpan={(survey.questions?.length || 0) + 6}
                        className="text-center py-8 text-muted-foreground"
                      >
                        Ainda não existem respostas.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="missing">
          <Card>
            <CardHeader>
              <CardTitle>
                Funcionários que ainda não responderam
              </CardTitle>
            </CardHeader>

            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nº</TableHead>
                    <TableHead>Nome</TableHead>
                    <TableHead>Email</TableHead>
                  </TableRow>
                </TableHeader>

                <TableBody>
                  {missingEmployees.length > 0 ? (
                    missingEmployees.map((emp) => (
                      <TableRow key={emp.id}>
                        <TableCell>{emp.employee_number}</TableCell>
                        <TableCell>{emp.full_name}</TableCell>
                        <TableCell>{emp.email}</TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={3} className="text-center py-8">
                        {surveyParticipation.eligible === 0 ? "Não existem destinatários atuais." : "Todos os destinatários atuais responderam."}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {canExport && <ExportColumnsModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        survey={survey}
        responses={visibleResponses}
        recipients={getSurveyRecipients(employees, survey)}
        employee={employee}
        permissions={permissions}
      />}
    </div>
  );
}