import { LIST_STALE_MS } from "./data-queries.js";

async function fetchSurveysByType(client, isTemplate) {
  const pageSize = 200;
  const surveys = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client.from('surveys').select('*')
      .eq('is_template', isTemplate).order('created_at', { ascending: false })
      .order('id', { ascending: true }).range(offset, offset + pageSize - 1);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Não foi possível consultar os questionários.');
    surveys.push(...data);
    if (data.length < pageSize) return surveys;
  }
}

export const fetchSurveyList = client => fetchSurveysByType(client, false);
export const fetchTemplates = client => fetchSurveysByType(client, true);

export function surveyListQuery(client) {
  return { queryKey: ["surveys", "recipient-list"], queryFn: () => fetchSurveyList(client), staleTime: LIST_STALE_MS };
}
