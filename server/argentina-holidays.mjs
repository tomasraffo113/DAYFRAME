import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const LA_NACION_URL = year => `https://www.lanacion.com.ar/feriados/${year}/`;
export const LAW_27399_URL = 'https://www.argentina.gob.ar/normativa/nacional/ley-27399-281835/texto';
export const DECREE_614_URL = 'https://www.argentina.gob.ar/normativa/nacional/416911';
export const HOLIDAY_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const monthNames = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const officialLawSource = { name: 'Ley 27.399 · Argentina.gob.ar', url: LAW_27399_URL };
const decreeSource = { name: 'Decreto 614/2025 · Argentina.gob.ar', url: DECREE_614_URL };

function decodeHtml(value) {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, value) => String.fromCodePoint(Number(value)))
    .replace(/&#x([\da-f]+);/gi, (_, value) => String.fromCodePoint(parseInt(value, 16)))
    .replace(/\s+/g, ' ')
    .trim();
}

function validDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function dateKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day, 12));
}

function addDays(date, amount) {
  return dateKey(new Date(new Date(`${date}T12:00:00Z`).valueOf() + amount * 86400000));
}

function expectedSourceDate(name, type, year) {
  const normalized=name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const easter=dateKey(easterSunday(year));
  if(type==='national_transferable') {
    if(normalized.includes('guemes'))return `${year}-06-17`;
    if(normalized.includes('san martin'))return `${year}-08-17`;
    if(normalized.includes('diversidad cultural'))return `${year}-10-12`;
    if(normalized.includes('soberania'))return `${year}-11-20`;
    return null;
  }
  if(type!=='national_immovable')return null;
  if(normalized.includes('ano nuevo'))return `${year}-01-01`;
  if(normalized.includes('carnaval'))return addDays(easter,-48);
  if(normalized.includes('memoria por la verdad'))return `${year}-03-24`;
  if(normalized.includes('viernes santo'))return addDays(easter,-2);
  if(normalized.includes('veterano')||normalized.includes('malvinas'))return `${year}-04-02`;
  if(normalized.includes('trabajador'))return `${year}-05-01`;
  if(normalized.includes('revolucion de mayo'))return `${year}-05-25`;
  if(normalized.includes('manuel belgrano'))return `${year}-06-20`;
  if(normalized.includes('independencia'))return `${year}-07-09`;
  if(normalized.includes('inmaculada concepcion'))return `${year}-12-08`;
  if(normalized.includes('navidad'))return `${year}-12-25`;
  return null;
}

function shiftedMonday(originalDate) {
  const day = new Date(`${originalDate}T12:00:00Z`).getUTCDay();
  if (day === 2 || day === 3) return dateKey(new Date(new Date(`${originalDate}T12:00:00Z`).valueOf() - (day - 1) * 86400000));
  if (day === 4 || day === 5) return dateKey(new Date(new Date(`${originalDate}T12:00:00Z`).valueOf() + (8 - day) * 86400000));
  return originalDate;
}

function recordId(date, name, type) {
  const slug = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `ar-national-${date}-${type}-${slug}`;
}

function makeRecord({ date, name, description, type, status, originalDate = null, sourceUrl, now, verification = officialLawSource }) {
  return {
    id: recordId(date, name, type),
    date,
    name,
    description,
    type,
    status,
    original_date: originalDate,
    source_name: 'La Nación',
    source_url: sourceUrl,
    verification_source_name: verification.name,
    verification_source_url: verification.url,
    last_verified_at: now,
    updated_at: now,
  };
}

export function parseLaNacionPage(html, year, now = new Date().toISOString()) {
  if (!Number.isInteger(year) || year < 1900 || year > 2200) throw new Error('Año fuera del rango admitido.');
  const anchors = [...html.matchAll(new RegExp(`<a\\b[^>]*href=["'](?:https?:\\/\\/www\\.lanacion\\.com\\.ar)?\\/feriados\\/${year}\\/([^/"']+)\\/["'][^>]*>([\\s\\S]*?)<\\/a>`, 'gi'))];
  const monthAnchors = anchors
    .map(match => ({ index: match.index, slug: decodeHtml(match[1]).toLowerCase(), title: decodeHtml(match[2]).toLowerCase() }))
    .filter(item => monthNames.includes(item.slug) && monthNames.includes(item.title));
  const uniqueMonths = [...new Set(monthAnchors.map(item => item.slug))];
  if (uniqueMonths.length !== 12) throw new Error(`La página no contiene los 12 meses completos (${uniqueMonths.length}/12).`);

  const rawItems = [];
  for (let index = 0; index < monthAnchors.length; index += 1) {
    const anchor = monthAnchors[index];
    const month = monthNames.indexOf(anchor.slug);
    const end = monthAnchors[index + 1]?.index ?? html.length;
    const section = html.slice(anchor.index, end);
    const rows = [...section.matchAll(/<li\b[^>]*>\s*<span\b[^>]*class=["']([^"']*)["'][^>]*>\s*(\d{1,2})\s*<\/span>\s*<h4\b[^>]*>([\s\S]*?)<\/h4>\s*<\/li>/gi)];
    for (const row of rows) {
      const classes = row[1].toLowerCase();
      const day = Number(row[2]);
      const name = decodeHtml(row[3]);
      const date = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (!validDateKey(date) || !name) throw new Error(`Registro inválido en ${anchor.slug}: ${row[2]} ${name}`);
      let type = 'unclassified';
      if (classes.includes('immovable')) type = 'national_immovable';
      else if (classes.includes('transferable')) type = 'national_transferable';
      else if (/touris|tur[ií]st|puente/.test(classes) || /fines turísticos|puente turístico/i.test(name)) type = 'tourism_non_working';
      else if (/non.?working|no.?laborable/.test(classes) || /jueves santo/i.test(name)) type = 'non_working';
      rawItems.push({ date, name, type });
    }
  }
  const uniqueItems = new Map(rawItems.map(item => [`${item.date}:${item.name.toLowerCase()}`, item]));
  if (uniqueItems.size < 14) throw new Error(`La página parece incompleta: solo contiene ${uniqueItems.size} registros.`);
  if (![...uniqueItems.values()].some(item => item.type === 'national_immovable') || ![...uniqueItems.values()].some(item => item.type === 'national_transferable')) {
    throw new Error('La página no distingue los feriados inamovibles y trasladables.');
  }

  const sourceUrl = LA_NACION_URL(year);
  const records = [];
  for (const item of uniqueItems.values()) {
    const expectedDate=expectedSourceDate(item.name,item.type,year);
    const normalizedName=item.name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    const isSecondCarnivalDay=item.type==='national_immovable'&&normalizedName.includes('carnaval')&&item.date===addDays(dateKey(easterSunday(year)),-47);
    const sourceMatchesOfficialRule=expectedDate===item.date||isSecondCarnivalDay;
    if (item.type === 'national_transferable') {
      const date = shiftedMonday(item.date);
      const weekday = new Date(`${item.date}T12:00:00Z`).getUTCDay();
      if (!sourceMatchesOfficialRule) {
        records.push(makeRecord({
          date: item.date,
          name: item.name,
          description: `La Nación muestra esta fecha como trasladable, pero no coincide con la fecha de origen prevista por la Ley 27.399. Se conserva como pendiente hasta contrastar una norma oficial para ${year}.`,
          type: 'national_transferable',
          status: 'pending',
          originalDate: item.date,
          sourceUrl,
          now,
        }));
      } else if (date !== item.date) {
        records.push(makeRecord({
          date,
          name: item.name,
          description: `Feriado nacional trasladado desde el ${item.date} al lunes por aplicación del artículo 6 de la Ley 27.399.`,
          type: 'national_transferred',
          status: 'modified',
          originalDate: item.date,
          sourceUrl,
          now,
        }));
      } else if (weekday === 0 || weekday === 6) {
        records.push(makeRecord({
          date: item.date,
          name: item.name,
          description: `Fecha original de un feriado nacional trasladable. El Decreto 614/2025 permite trasladarlo al viernes anterior o al lunes siguiente; falta publicar la decisión para ${year}.`,
          type: 'national_transferable',
          status: 'pending',
          originalDate: item.date,
          sourceUrl,
          now,
          verification: decreeSource,
        }));
      } else {
        records.push(makeRecord({
          date: item.date,
          name: item.name,
          description: 'Feriado nacional trasladable establecido por el artículo 1 de la Ley 27.399; este año no requiere traslado.',
          type: 'national_transferable',
          status: 'confirmed',
          originalDate: item.date,
          sourceUrl,
          now,
        }));
      }
      continue;
    }
    const confirmed = item.type === 'national_immovable'&&sourceMatchesOfficialRule;
    records.push(makeRecord({
      date: item.date,
      name: item.name,
      description: confirmed
        ? 'Feriado nacional inamovible establecido por el artículo 1 de la Ley 27.399.'
        : item.type==='national_immovable'
          ? `La fecha publicada por La Nación no coincide con la prevista por la Ley 27.399 (fecha legal esperada: ${expectedDate??'sin regla identificada'}). Queda pendiente de verificación oficial.`
          : 'La Nación menciona esta fecha como día no laborable o turístico; su aplicación nacional requiere confirmación oficial.',
      type: item.type,
      status: confirmed ? 'confirmed' : 'pending',
      originalDate: item.date,
      sourceUrl,
      now,
      verification: confirmed ? officialLawSource : { name: 'Pendiente de norma oficial', url: LAW_27399_URL },
    }));
  }

  const thursdayBeforeEaster = easterSunday(year);
  thursdayBeforeEaster.setUTCDate(thursdayBeforeEaster.getUTCDate() - 3);
  const thursdayKey = dateKey(thursdayBeforeEaster);
  if (!records.some(item => item.date === thursdayKey && /jueves santo/i.test(item.name))) {
    records.push(makeRecord({
      date: thursdayKey,
      name: 'Jueves Santo',
      description: 'Día no laborable establecido por el artículo 1 de la Ley 27.399. En el sector privado, la adhesión depende del empleador.',
      type: 'non_working',
      status: 'confirmed',
      originalDate: thursdayKey,
      sourceUrl,
      now,
      verification: officialLawSource,
    }));
  }

  records.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  const seen = new Set();
  for (const record of records) {
    const key = `${record.date}:${record.name.toLowerCase()}`;
    if (seen.has(key)) throw new Error(`Registro duplicado en ${record.date}: ${record.name}`);
    seen.add(key);
  }
  return records;
}

function validCachedPayload(value, year) {
  return value?.year === year && Array.isArray(value.items) && value.items.length >= 14
    && typeof value.checked_at === 'string' && typeof value.updated_at === 'string'
    && value.items.every(item => typeof item.id === 'string' && validDateKey(item.date) && typeof item.name === 'string');
}

export function createArgentinaHolidayService({
  cacheDirectory = join(process.cwd(), '.data', 'argentina-holidays'),
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  maxAgeMs = HOLIDAY_CACHE_MAX_AGE_MS,
} = {}) {
  const inFlight = new Map();
  const memoryCache = new Map();
  const lastFailedAttempt = new Map();
  async function readFailedAttempt(year) {
    if(lastFailedAttempt.has(year))return lastFailedAttempt.get(year);
    try {
      const value=JSON.parse(await readFile(join(cacheDirectory,`${year}.attempt.json`),'utf8'));
      if(value?.year===year&&Number.isFinite(value.at)&&typeof value.message==='string'){
        lastFailedAttempt.set(year,{at:value.at,message:value.message});
        return lastFailedAttempt.get(year);
      }
    } catch {}
    return null;
  }
  async function writeFailedAttempt(year,attempt) {
    lastFailedAttempt.set(year,attempt);
    try {
      await mkdir(cacheDirectory,{recursive:true});
      const destination=join(cacheDirectory,`${year}.attempt.json`);
      const temporary=`${destination}.${process.pid}.tmp`;
      await writeFile(temporary,JSON.stringify({year,...attempt}),'utf8');
      await rename(temporary,destination);
    } catch {}
  }
  async function readCache(year) {
    if(memoryCache.has(year))return memoryCache.get(year);
    try {
      const cached = JSON.parse(await readFile(join(cacheDirectory, `${year}.json`), 'utf8'));
      if(validCachedPayload(cached,year)){memoryCache.set(year,cached);return cached;}
      return null;
    } catch { return null; }
  }
  async function writeCache(year, payload) {
    await mkdir(cacheDirectory, { recursive: true });
    const destination = join(cacheDirectory, `${year}.json`);
    const temporary = `${destination}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(payload, null, 2), 'utf8');
    await rename(temporary, destination);
    memoryCache.set(year,payload);
    lastFailedAttempt.delete(year);
    try { await unlink(join(cacheDirectory,`${year}.attempt.json`)); } catch {}
  }
  async function getYear(year) {
    if (!Number.isInteger(year) || year < 1900 || year > 2200) throw new Error('Año inválido.');
    if (inFlight.has(year)) return inFlight.get(year);
    const pending = (async () => {
      const cached = await readCache(year);
      const timestamp = now();
      if (cached && timestamp - Date.parse(cached.checked_at) < maxAgeMs) return cached;
      const failedAttempt=await readFailedAttempt(year);
      if(!cached&&failedAttempt&&timestamp-failedAttempt.at<maxAgeMs)throw new Error(failedAttempt.message);
      try {
        const response = await fetchImpl(LA_NACION_URL(year), {
          headers: { accept: 'text/html', 'user-agent': 'DAYFRAME/1.0 (national-holiday calendar)' },
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error(`La Nación respondió HTTP ${response.status}.`);
        const html = await response.text();
        const checkedAt = new Date(now()).toISOString();
        const items = parseLaNacionPage(html, year, checkedAt);
        const result = { year, items, checked_at: checkedAt, updated_at: checkedAt, refresh_error: null };
        await writeCache(year, result);
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'No se pudo actualizar la fuente.';
        if (cached) {
          const fallback = { ...cached, checked_at: new Date(now()).toISOString(), refresh_error: message };
          memoryCache.set(year,fallback);
          try { await writeCache(year, fallback); } catch {}
          await writeFailedAttempt(year,{at:now(),message});
          return fallback;
        }
        await writeFailedAttempt(year,{at:now(),message});
        throw new Error(message);
      }
    })();
    inFlight.set(year, pending);
    try { return await pending; }
    finally { inFlight.delete(year); }
  }
  return { getYear };
}
