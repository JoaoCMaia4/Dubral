import { catalogQuery } from "@/lib/data-queries";
import React, { useMemo } from "react";
import { surveyListQuery } from "@/lib/survey-list";
import { calculateReports, monthlyHistory, fetchReportRows, fetchReportResponses } from "@/lib/report-statistics";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabaseClient";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
} from "recharts";
import { FileText, Users, BarChart3, TrendingUp, Loader2 } from "lucide-react";

export default function Reports() {
  const surveysQuery = useQuery({...surveyListQuery(supabase)});
  const responsesQuery = useQuery({queryKey: ["allResponses"], queryFn: () => fetchReportResponses(supabase)});
  const employeesQuery = useQuery({queryKey: ["employees", "reports"], queryFn: () => fetchReportRows(supabase,"employees","*,employee_positions(position_id)")});
  const sectorsQuery = useQuery({...catalogQuery(supabase, "sectors")});
  const positionsQuery = useQuery({...catalogQuery(supabase, "positions")});
  const queries = [surveysQuery,responsesQuery,employeesQuery,sectorsQuery,positionsQuery];
  const {data:surveys = []} = surveysQuery;
  const {data:responses = []} = responsesQuery;
  const {data:employees = []} = employeesQuery;
  const {data:sectors = []} = sectorsQuery;
  const {data:positions = []} = positionsQuery;
  const activeEmployees = employees.filter(e=>e.status === "active" || !e.status);
  const {totalResponses,manualResponses,unlinkedResponses,avgResponseRate,sectorParticipation,positionParticipation} = useMemo(()=>calculateReports({surveys,responses,employees,sectors,positions}),[surveys,responses,employees,sectors,positions]);
  const monthlyChart = useMemo(()=>monthlyHistory(surveys),[surveys]);
  if (queries.some(q=>q.isError)) return <div role="alert" className="space-y-3 py-8"><p className="text-destructive">Não foi possível carregar todos os dados dos relatórios.</p><Button variant="outline" onClick={()=>queries.forEach(q=>q.refetch())}>Tentar novamente</Button></div>;
  if (queries.some(q=>q.isPending)) return <div className="flex items-center justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Relatórios</h1>
        <p className="text-muted-foreground mt-1">
          Estatísticas globais da plataforma. A participação utiliza os destinatários atuais de cada questionário iniciado (ativo ou encerrado).
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
              <FileText className="w-5 h-5 text-primary" />
            </div>

            <div>
              <p className="text-sm text-muted-foreground">
                Total Questionários
              </p>
              <p className="text-2xl font-bold">{surveys.length}</p>
            </div>
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-success/10 flex items-center justify-center">
              <BarChart3 className="w-5 h-5 text-success" />
            </div>

            <div>
              <p className="text-sm text-muted-foreground">Total Respostas</p>
              <p className="text-2xl font-bold">{totalResponses}</p>
              <p className="text-xs text-muted-foreground">{manualResponses} manuais · {totalResponses-manualResponses} digitais</p>
            </div>
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-warning/10 flex items-center justify-center">
              <TrendingUp className="w-5 h-5 text-warning" />
            </div>

            <div>
              <p className="text-sm text-muted-foreground">
                Taxa Média Resposta
              </p>
              <p className="text-2xl font-bold">{avgResponseRate === null ? "—" : `${avgResponseRate.toLocaleString("pt-PT", {maximumFractionDigits:1})}%`}</p>
            </div>
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-chart-5/10 flex items-center justify-center">
              <Users className="w-5 h-5 text-chart-5" />
            </div>

            <div>
              <p className="text-sm text-muted-foreground">
                Funcionários Ativos
              </p>
              <p className="text-2xl font-bold">{activeEmployees.length}</p>
            </div>
          </div>
        </Card>
      </div>

      {unlinkedResponses > 0 && <p className="text-sm text-muted-foreground">{unlinkedResponses} resposta(s) sem funcionário associado: incluídas no total, mas não na participação.</p>}
      <p className="text-xs text-muted-foreground">Taxa média: média simples das taxas dos questionários com destinatários. Por setor e cargo: respostas de destinatários / oportunidades de resposta. Um funcionário com vários cargos pode integrar vários grupos.</p>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Participação por Setor</CardTitle>
          </CardHeader>

          <CardContent>
            {sectorParticipation.length === 0 ? (
              <p className="text-center py-8 text-sm text-muted-foreground">
                Sem dados disponíveis
              </p>
            ) : (
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={sectorParticipation}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="hsl(var(--border))"
                  />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v, n, item) => [`${v}% (${item.payload.respostas}/${item.payload.elegiveis})`, "Participação"]} />
                  <Bar
                    dataKey="taxa"
                    fill="hsl(225, 73%, 57%)"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Participação por Cargo</CardTitle>
          </CardHeader>

          <CardContent>
            {positionParticipation.length === 0 ? (
              <p className="text-center py-8 text-sm text-muted-foreground">
                Sem dados disponíveis
              </p>
            ) : (
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={positionParticipation}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="name" tick={{fontSize:11}} />
                  <YAxis domain={[0,100]} unit="%" tick={{fontSize:11}} />
                  <Tooltip formatter={(v,n,item)=>[`${v}% (${item.payload.respostas}/${item.payload.elegiveis})`, "Participação"]} />
                  <Bar dataKey="taxa" fill="hsl(173, 58%, 39%)" radius={[4,4,0,0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-lg">
              Histórico de Questionários — últimos 6 meses
            </CardTitle>
          </CardHeader>

          <CardContent>
            {monthlyChart.length === 0 ? (
              <p className="text-center py-8 text-sm text-muted-foreground">
                Sem dados disponíveis
              </p>
            ) : (
              <ResponsiveContainer width="100%" height={250}>
                <LineChart data={monthlyChart}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="hsl(var(--border))"
                  />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Line
                    type="monotone"
                    dataKey="questionarios"
                    stroke="hsl(225, 73%, 57%)"
                    strokeWidth={2}
                    dot={{ r: 4 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}