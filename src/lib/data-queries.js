// Query shapes are part of the cache key. Keep summary and administrative rows separate.
export const CATALOG_STALE_MS = 30_000;
export const LIST_STALE_MS = 15_000;
const PAGE_SIZE = 200;

export async function fetchOrderedRows(client, table, columns, sort = 'name', ascending = true) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    let query = client.from(table).select(columns).order(sort, { ascending });
    if (sort !== 'id') query = query.order('id', { ascending: true });
    const { data, error } = await query.range(offset, offset + PAGE_SIZE - 1);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Não foi possível consultar os registos.');
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
}

export async function fetchExactCount(client, table) {
  const { count, error } = await client.from(table).select('id', { count: 'exact', head: true });
  if (error) throw error;
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('Não foi possível consultar o total.');
  return count;
}

export function countQuery(client, table) {
  return { queryKey: [table, 'count'], queryFn: () => fetchExactCount(client, table), staleTime: CATALOG_STALE_MS };
}

export function catalogQuery(client, table) {
  return { queryKey: [table, 'summary'], queryFn: () => fetchOrderedRows(client, table, 'id,name'), staleTime: CATALOG_STALE_MS };
}

export function employeeDirectoryQuery(client) {
  return { queryKey: ['employees', 'directory'], queryFn: () => fetchOrderedRows(client, 'employees',
    'id,auth_user_id,employee_number,full_name,email,sector_id,role,sector:sectors(id,name),employee_positions(position:positions(id,name))', 'employee_number') };
}

// Catalog changes can also affect employee joins and the historical results display.
export function invalidateCatalogViews(queryClient, table) {
  return Promise.all([ [table], ['employees'], ['surveyResponses'], ['route-access'] ]
    .map(queryKey => queryClient.invalidateQueries({ queryKey })));
}
