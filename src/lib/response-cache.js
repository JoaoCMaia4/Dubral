// The database maintains response_count. Refresh every view that depends on a response.
export function invalidateResponseViews(queryClient, surveyId) {
  const keys = [ ['surveys'], ['survey', surveyId], ['allSurveys'], ['allResponses'],
    ['surveyResponses', surveyId], ['myResponses'], ['myResponse', surveyId],
    ['manualResponse', surveyId], ['route-access'] ];
  return Promise.all(keys.map(queryKey => queryClient.invalidateQueries({queryKey})));
}

export async function deleteSurveyResponse(client, surveyId, response) {
  if (surveyId == null || response?.id == null) throw new Error('Resposta inválida.');
  const table = response.is_manual ? 'manual_survey_responses' : 'survey_responses';
  const {data,error} = await client.from(table).delete().eq('id',response.id)
    .eq('survey_id',surveyId).select('id').maybeSingle();
  if (error) throw error;
  if (data?.id == null || String(data.id) !== String(response.id)) throw new Error('Não foi possível confirmar a eliminação da resposta.');
  return data;
}
