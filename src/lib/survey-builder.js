import { isValidId, validateSurveyTarget } from './survey-targeting.js';

export const QUESTION_TYPES = Object.freeze([
  { value: 'short_text', label: 'Resposta curta' },
  { value: 'long_text', label: 'Texto longo' },
  { value: 'multiple_choice', label: 'Escolha múltipla' },
  { value: 'checkbox', label: 'Caixa de seleção' },
  { value: 'dropdown', label: 'Lista suspensa' },
  { value: 'scale', label: 'Escala de avaliação' },
  { value: 'yes_no', label: 'Sim/Não' },
  { value: 'date', label: 'Data' },
  { value: 'time', label: 'Hora' },
]);
export const hasOptions = type => ['multiple_choice', 'checkbox', 'dropdown'].includes(type);
export const MAX_SCALE_CHOICES = 100;
const text = value => typeof value === 'string' ? value.trim() : '';

function integer(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^-?\d+$/.test(value))) return NaN;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : NaN;
}
export function scaleValues(question) {
  const min = integer(question?.min_value ?? 1);
  const max = integer(question?.max_value ?? 5);
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || max <= min || max - min >= MAX_SCALE_CHOICES) return [];
  return Array.from({ length: max - min + 1 }, (_, i) => min + i);
}

export function toDatetimeLocalValue(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function datetimeLocalToIso(value, original, label) {
  if (!value) {
    if (original && !toDatetimeLocalValue(original)) throw new Error(`Corrija a data/hora de ${label}.`);
    return null;
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error(`A data/hora de ${label} é inválida.`);
  // Preserve the original precision and offset when the displayed minute did not change.
  if (original && value === toDatetimeLocalValue(original)) return new Date(original).toISOString();
  const date = new Date(value);
  if (toDatetimeLocalValue(date) !== value) throw new Error(`A data/hora de ${label} é inválida.`);
  return date.toISOString();
}

export function moveQuestion(questions, from, to) {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= questions.length || to >= questions.length || from === to) return questions;
  const reordered = [...questions];
  const [question] = reordered.splice(from, 1);
  reordered.splice(to, 0, question);
  return reordered;
}

export function nextOptionLabel(options = []) {
  const used = new Set(options.map(option => text(option).toLocaleLowerCase('pt-PT')));
  let n = 1;
  while (used.has(`opção ${n}`)) n++;
  return `Opção ${n}`;
}

export function questionStructureLocked(existing) {
  return !!existing && (existing.status !== 'draft' || Number(existing.response_count) > 0);
}
function questionShape(question) {
  return JSON.stringify([question.type, !!question.required,
    hasOptions(question.type) ? question.options ?? [] : null,
    question.type === 'scale' ? integer(question.min_value ?? 1) : null,
    question.type === 'scale' ? integer(question.max_value ?? 5) : null]);
}

export function validateQuestions(questions, existing = null) {
  if (!Array.isArray(questions) || !questions.length) throw new Error('Adicione pelo menos uma pergunta.');
  const ids = new Set();
  const locked = questionStructureLocked(existing);
  const originals = new Map((existing?.questions || []).map(q => [String(q.id), q]));
  if (locked && questions.length !== originals.size) throw new Error('Não é possível adicionar ou remover perguntas de um questionário já publicado. Duplique-o para alterar a estrutura.');
  return questions.map((question, index) => {
    const prefix = `Pergunta ${index + 1}: `;
    if (!question || !isValidId(question.id) || ids.has(String(question.id))) throw new Error(prefix + 'identificador inválido ou repetido.');
    ids.add(String(question.id));
    if (!text(question.title)) throw new Error(prefix + 'o título é obrigatório.');
    if (!QUESTION_TYPES.some(type => type.value === question.type)) throw new Error(prefix + 'tipo inválido.');
    const original = originals.get(String(question.id));
    if (locked && (!original || questionShape(original) !== questionShape(question))) throw new Error(prefix + 'a estrutura de um questionário publicado não pode ser alterada. Duplique-o para criar uma nova versão.');
    const normalized = { ...question, title: text(question.title), description: text(question.description), required: !!question.required };
    if (hasOptions(question.type)) {
      if (!Array.isArray(question.options) || question.options.length < 2) throw new Error(prefix + 'adicione pelo menos duas opções.');
      const options = question.options.map(text);
      if (options.some(option => !option)) throw new Error(prefix + 'preencha todas as opções.');
      if (new Set(options.map(option => option.normalize('NFC').toLocaleLowerCase('pt-PT'))).size !== options.length) throw new Error(prefix + 'existem opções repetidas.');
      // Published answers store the option string; never silently rewrite it.
      normalized.options = locked ? [...question.options] : options;
    }
    if (question.type === 'scale') {
      const values = scaleValues(question);
      if (!values.length) throw new Error(prefix + `a escala deve ter limites inteiros crescentes e no máximo ${MAX_SCALE_CHOICES} valores.`);
      normalized.min_value = values[0];
      normalized.max_value = values.at(-1);
    }
    return normalized;
  });
}

export function buildSurveyPayload(form, status, existing = null, now = Date.now()) {
  if (!['draft', 'active', 'scheduled', 'closed', 'archived'].includes(status)) throw new Error('Estado do questionário inválido.');
  if (existing && existing.status !== 'draft' && status !== existing.status) throw new Error('O estado de um questionário publicado não pode ser alterado neste editor.');
  if (!existing && !['draft', 'active'].includes(status)) throw new Error('Estado inicial inválido.');
  if (!text(form.title)) throw new Error('O título do questionário é obrigatório.');
  const questions = validateQuestions(form.questions, existing);
  const start = datetimeLocalToIso(form.start_date, existing?.start_date, 'início');
  const end = datetimeLocalToIso(form.end_date, existing?.end_date, 'fim');
  if (start && end && Date.parse(end) <= Date.parse(start)) throw new Error('A data/hora de fim tem de ser posterior à data/hora de início.');
  if (status === 'active' && (!existing || existing.status === 'draft') && end && Date.parse(end) <= now) throw new Error('A data/hora de fim tem de ser futura para publicar.');
  return { title: text(form.title), description: text(form.description) || null, questions,
    ...validateSurveyTarget(form, ['active', 'scheduled'].includes(status) ? 'active' : status),
    start_date: start, end_date: end, is_template: !!form.is_template, status };
}

// Explicit allowlist prevents a duplicate/template inheriting notification history or IDs.
export function copySurveyDraft(source, { title, employeeId, template = false } = {}) {
  return { title, description: source.description ?? null, questions: source.questions ?? [],
    target_type: source.target_type, target_sector_ids: source.target_sector_ids ?? [],
    target_position_ids: source.target_position_ids ?? [], target_user_ids: source.target_user_ids ?? [],
    start_date: null, end_date: null, notification_sent_at: null, status: 'draft',
    response_count: 0, is_template: template, template_name: template ? title : null, created_by_id: employeeId ?? null };
}
