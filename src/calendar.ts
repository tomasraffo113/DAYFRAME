export type EventCategory = 'Trabajo' | 'Personal' | 'Salud' | 'Estudio' | 'Otro';
export type EventItem = {
  id: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  category: EventCategory;
  description: string;
  color: string;
};
export type CalendarPeriod = {
  id:string;
  user_id:string;
  title:string;
  category:string;
  start_date:string;
  end_date:string;
  color:string;
  priority:number;
  description:string;
  created_at:string;
  updated_at:string;
};
export type PeriodLabel = CalendarPeriod;
export type DayColors = Record<string, string>;
export type CalendarDay = { month: number; day: number; key: string; valid: boolean; weekend: boolean };
export type TaskItem = { id:string; date:string; title:string; completed:boolean };
export type LegendItem = { id:string; name:string; color:string };
export type HolidayType = 'national_immovable'|'national_transferable'|'national_transferred'|'non_working'|'tourism_non_working'|'unclassified';
export type HolidayStatus = 'confirmed'|'pending'|'modified'|'unconfirmed';
export type HolidayRecord = {
  id:string;
  date:string;
  name:string;
  description:string;
  type:HolidayType;
  status:HolidayStatus;
  original_date:string|null;
  source_name:string;
  source_url:string;
  verification_source_name:string;
  verification_source_url:string;
  last_verified_at:string;
  updated_at:string;
};
export type HolidayResponse = { year:number; items:HolidayRecord[]; checked_at:string; updated_at:string; refresh_error:string|null };
export type SnapshotHistory = { past:string[]; future:string[]; current:string|null };
const KEY = 'dayframe.events.v2';
const LEGACY_KEY = 'dayframe.events.v1';
const DAY_COLORS_KEY = 'dayframe.day-colors.v1';
const PERIOD_LABELS_KEY = 'dayframe.period-labels.v1';
const PERIODS_KEY = 'dayframe.periods.v2';
const PALETTE_KEY = 'dayframe.personal-palette.v1';
const TASKS_KEY = 'dayframe.tasks.v1';
const LEGEND_KEY = 'dayframe.legend.v1';
const HOLIDAYS_ENABLED_KEY = 'dayframe.holidays.enabled.v1';
export const colors = ['#dc765a', '#738b70', '#7689b0', '#c59a4c', '#a67ba2'];
export const defaultPalette = ['#d8e8f4','#e1ebdc','#f1e2d5','#e8e0f1','#f1edcf'];
export const defaultLegend: LegendItem[] = [
  {id:'vacaciones',name:'Vacaciones',color:'#9bc9e8'},
  {id:'proyectos',name:'Proyectos',color:'#a9c6aa'},
  {id:'examenes',name:'Exámenes',color:'#ecd78a'},
  {id:'personal',name:'Personal',color:'#e7b4c9'},
];
const categories: EventCategory[] = ['Trabajo', 'Personal', 'Salud', 'Estudio', 'Otro'];

function nextHour(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return `${String((hours + 1) % 24).padStart(2, '0')}:${String(minutes || 0).padStart(2, '0')}`;
}

function normalizeEvent(value: Record<string, unknown>, index: number): EventItem | null {
  if (typeof value.title !== 'string' || typeof value.date !== 'string') return null;
  const startTime = typeof value.startTime === 'string' ? value.startTime : typeof value.time === 'string' ? value.time : '09:00';
  const category = categories.includes(value.category as EventCategory) ? value.category as EventCategory : 'Otro';
  return {
    id: typeof value.id === 'string' ? value.id : `migrated-${index}-${value.date}`,
    title: value.title,
    date: value.date,
    startTime,
    endTime: typeof value.endTime === 'string' ? value.endTime : nextHour(startTime),
    category,
    description: typeof value.description === 'string' ? value.description : '',
    color: typeof value.color === 'string' ? value.color : colors[0],
  };
}

export function readEvents(): EventItem[] {
  try {
    const value = localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY);
    if (!value) return [];
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item, index) => item && typeof item === 'object' ? normalizeEvent(item as Record<string, unknown>, index) : null).filter((item): item is EventItem => item !== null);
  }
  catch { return []; }
}
export function saveEvents(events: EventItem[]) { localStorage.setItem(KEY, JSON.stringify(events)); }
function validColor(value: unknown): value is string { return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value); }
export function readDayColors(): DayColors {
  try {
    const raw = localStorage.getItem(DAY_COLORS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string,string] => validColor(entry[1])));
  } catch { return {}; }
}
export function saveDayColors(value: DayColors) { localStorage.setItem(DAY_COLORS_KEY, JSON.stringify(value)); }
function validDateKey(value:unknown):value is string {
  if (typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date=new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf())&&date.toISOString().slice(0,10)===value;
}
function normalizePeriod(value:Record<string,unknown>,index:number,migratedAt:string):CalendarPeriod|null {
  const title=typeof value.title==='string'?value.title:typeof value.name==='string'?value.name:null;
  if (!title||!validDateKey(value.start_date)||!validDateKey(value.end_date)||value.start_date>value.end_date||!validColor(value.color)) return null;
  return {
    id:typeof value.id==='string'?value.id:`migrated-period-${index}-${value.start_date}`,
    user_id:typeof value.user_id==='string'?value.user_id:'local-user',
    title,
    category:typeof value.category==='string'?value.category:'Otro',
    start_date:value.start_date,
    end_date:value.end_date,
    color:value.color,
    priority:typeof value.priority==='number'&&Number.isFinite(value.priority)?value.priority:0,
    description:typeof value.description==='string'?value.description:'',
    created_at:typeof value.created_at==='string'?value.created_at:migratedAt,
    updated_at:typeof value.updated_at==='string'?value.updated_at:migratedAt,
  };
}
export function readPeriodLabels(): CalendarPeriod[] {
  try {
    const current=localStorage.getItem(PERIODS_KEY);
    const raw=current===null?localStorage.getItem(PERIOD_LABELS_KEY):current;
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const migratedAt=new Date().toISOString();
    return parsed.map((item,index)=>item&&typeof item==='object'?normalizePeriod(item as Record<string,unknown>,index,migratedAt):null).filter((item):item is CalendarPeriod=>item!==null);
  } catch { return []; }
}
export function savePeriodLabels(value: CalendarPeriod[]) { localStorage.setItem(PERIODS_KEY, JSON.stringify(value)); }
export function readPalette(): string[] {
  try {
    const raw = localStorage.getItem(PALETTE_KEY);
    if (!raw) return defaultPalette;
    const parsed: unknown = JSON.parse(raw);
    const palette = Array.isArray(parsed) ? parsed.filter(validColor).slice(0, 8) : [];
    return palette.length >= 3 ? palette : defaultPalette;
  } catch { return defaultPalette; }
}
export function savePalette(value: string[]) { localStorage.setItem(PALETTE_KEY, JSON.stringify(value)); }
export function readTasks(): TaskItem[] {
  try {
    const parsed:unknown=JSON.parse(localStorage.getItem(TASKS_KEY)??'[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item):item is TaskItem=>!!item&&typeof item==='object'&&typeof item.id==='string'&&typeof item.date==='string'&&typeof item.title==='string'&&typeof item.completed==='boolean');
  } catch { return []; }
}
export function saveTasks(value:TaskItem[]) { localStorage.setItem(TASKS_KEY,JSON.stringify(value)); }
export function readLegend():LegendItem[] {
  try {
    const parsed:unknown=JSON.parse(localStorage.getItem(LEGEND_KEY)??'null');
    if (parsed===null) return defaultLegend;
    if (!Array.isArray(parsed)) return defaultLegend;
    return parsed.filter((item):item is LegendItem=>!!item&&typeof item==='object'&&typeof item.id==='string'&&typeof item.name==='string'&&validColor(item.color)).slice(0,8);
  } catch { return defaultLegend; }
}
export function saveLegend(value:LegendItem[]) { localStorage.setItem(LEGEND_KEY,JSON.stringify(value)); }
export function readHolidaysEnabled() { return localStorage.getItem(HOLIDAYS_ENABLED_KEY)==='true'; }
export function saveHolidaysEnabled(value:boolean) { localStorage.setItem(HOLIDAYS_ENABLED_KEY,String(value)); }
export function buildHolidayDayMap(items:HolidayRecord[]) {
  const byDate=new Map<string,Map<string,HolidayRecord>>();
  const score=(item:HolidayRecord)=>({confirmed:4,modified:3,pending:2,unconfirmed:1}[item.status]*100+(item.verification_source_url?10:0)+Math.min(9,item.description.trim().length/1000));
  for(const item of items){
    const nameKey=item.name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    const records=byDate.get(item.date)??new Map<string,HolidayRecord>();
    const previous=records.get(nameKey);
    if(!previous||score(item)>score(previous))records.set(nameKey,item);
    byDate.set(item.date,records);
  }
  const result=new Map<string,HolidayRecord[]>();
  for(const [date,records] of byDate)result.set(date,[...records.values()]);
  return result;
}
export function holidayTypeLabel(type:HolidayType) {
  switch(type) {
    case 'national_immovable': return 'Feriado nacional inamovible';
    case 'national_transferable': return 'Feriado nacional trasladable';
    case 'national_transferred': return 'Feriado nacional trasladado';
    case 'non_working': return 'Día no laborable';
    case 'tourism_non_working': return 'Día no laborable con fines turísticos';
    default: return 'Fecha pendiente de clasificación';
  }
}
export function holidayStatusLabel(status:HolidayStatus) {
  switch(status) {
    case 'confirmed': return 'Confirmado';
    case 'modified': return 'Fecha trasladada';
    case 'pending': return 'Pendiente de confirmación';
    default: return 'No confirmado';
  }
}
export function isHolidayVisuallyConfirmed(item:HolidayRecord) { return item.status==='confirmed'||item.status==='modified'; }
export function holidayCellFill(item:HolidayRecord) {
  if(!isHolidayVisuallyConfirmed(item))return null;
  return '#e9e9e9';
}
export function holidayMarkerColor(item:HolidayRecord) {
  if(item.status==='pending'||item.status==='unconfirmed')return '#827b70';
  if(item.type==='non_working')return '#8a7658';
  if(item.type==='tourism_non_working')return '#687d6a';
  return '#5f666c';
}
function holidayAnnualAbbreviation(name:string) {
  const normalized=name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  if(normalized.includes('ano nuevo'))return 'Año N.';
  if(normalized.includes('carnaval'))return 'Carn.';
  if(normalized.includes('memoria por la verdad'))return 'Mem.';
  if(normalized.includes('viernes santo'))return 'V.S.';
  if(normalized.includes('veterano')||normalized.includes('malvinas'))return 'Malv.';
  if(normalized.includes('trabajador'))return 'Trab.';
  if(normalized.includes('revolucion de mayo'))return 'R.M.';
  if(normalized.includes('guemes'))return 'Güem';
  if(normalized.includes('manuel belgrano'))return 'Bel.';
  if(normalized.includes('independencia'))return 'Ind.';
  if(normalized.includes('san martin'))return 'S.M.';
  if(normalized.includes('diversidad cultural'))return 'Div.';
  if(normalized.includes('soberania'))return 'Sob.';
  if(normalized.includes('inmaculada concepcion'))return 'Inm.';
  if(normalized.includes('navidad'))return 'Nav.';
  if(normalized.includes('jueves santo'))return 'J.S.';
  return name;
}
export function fitHolidayAnnotation(items:HolidayRecord[],availableWidth:number,zoomLevel:number) {
  const uniqueItems=[...new Map(items.map(item=>[item.name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(),item])).values()];
  if(!uniqueItems.length)return null;
  const annual=zoomLevel<1.6;
  const names=uniqueItems.map(item=>annual?holidayAnnualAbbreviation(item.name):item.name);
  const title=uniqueItems.map(item=>item.name).join(' · ');
  const preferredFontSize=annual?Math.min(8,Math.max(5.2,availableWidth*.23)):Math.min(14,Math.max(8,availableWidth*.18));
  const annualMinimum=Math.max(3.8,Math.min(5.2,availableWidth*.18));
  const fit=fitPeriodTitle(names.join(' · '),availableWidth,preferredFontSize,annual?annualMinimum:7);
  return fit?{...fit,title,color:'#555'}:null;
}
export function resolvedCalendarCellFill(dayKey:string,periodsByDate:Map<string,CalendarPeriod[]>,dayColors:DayColors,holidayItems:HolidayRecord[],holidaysEnabled:boolean) {
  if((periodsByDate.get(dayKey)?.length??0)>0||dayColors[dayKey])return resolvedCellColor(dayKey,periodsByDate,dayColors);
  if(!holidaysEnabled)return null;
  return holidayItems.map(holidayCellFill).find(value=>value!==null)??null;
}
export function recordSnapshot(history:SnapshotHistory,snapshot:string,limit=100) {
  if (history.current===null) { history.current=snapshot; return false; }
  if (history.current===snapshot) return false;
  history.past.push(history.current);
  if (history.past.length>limit) history.past.splice(0,history.past.length-limit);
  history.future=[]; history.current=snapshot;
  return true;
}
export function stepSnapshotHistory(history:SnapshotHistory,direction:'undo'|'redo') {
  const source=direction==='undo'?history.past:history.future;
  const destination=direction==='undo'?history.future:history.past;
  const next=source.pop();
  if (!next||history.current===null) return null;
  destination.push(history.current); history.current=next;
  return next;
}
export function dateKey(date: Date) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
export function zoomTransformAtPointer(current: {x:number;y:number;scale:number}, scale: number, px: number, py: number) {
  const worldX=(px-current.x)/current.scale;
  const worldY=(py-current.y)/current.scale;
  return {x:px-worldX*scale,y:py-worldY*scale,scale};
}
export function dateRangeKeys(start: string, end: string) {
  if (!start || !end || start > end) return [];
  const keys: string[] = [];
  const cursor = new Date(`${start}T12:00:00`);
  const last = new Date(`${end}T12:00:00`);
  while (cursor <= last && keys.length < 3700) { keys.push(dateKey(cursor)); cursor.setDate(cursor.getDate()+1); }
  return keys;
}
export function orderedDateRange(first: string, last: string) {
  return first<=last?{start:first,end:last}:{start:last,end:first};
}
export function buildPeriodDayMap(periods:CalendarPeriod[],year:number) {
  const byDate=new Map<string,CalendarPeriod[]>();
  const first=`${year}-01-01`,last=`${year}-12-31`;
  for (const period of periods) {
    const start=period.start_date<first?first:period.start_date;
    const end=period.end_date>last?last:period.end_date;
    if (start>end) continue;
    for (const key of dateRangeKeys(start,end)) byDate.set(key,[...(byDate.get(key)??[]),period]);
  }
  for (const items of byDate.values()) items.sort((a,b)=>b.priority-a.priority||a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id));
  return byDate;
}
export type PeriodTitleSegment = { periodId:string; title:string; month:number; startDay:number; endDay:number; priority:number };
export function buildPeriodTitleSegments(months:CalendarDay[][],periodsByDate:Map<string,CalendarPeriod[]>) {
  const candidates:PeriodTitleSegment[]=[];
  months.forEach((cells,month)=>{
    const active:{period:CalendarPeriod|null}={period:null};
    let startDay=0;
    let lastDay=0;
    const finish=()=>{
      const period=active.period;
      if(period)candidates.push({periodId:period.id,title:period.title,month,startDay,endDay:lastDay,priority:period.priority});
      active.period=null;
    };
    for(const cell of cells){
      if(!cell.valid)continue;
      const winner=periodsByDate.get(cell.key)?.[0]??null;
      if(winner&&winner.id===active.period?.id&&cell.day===lastDay+1){lastDay=cell.day;continue;}
      finish();
      if(winner){active.period=winner;startDay=cell.day;lastDay=cell.day;}
    }
    finish();
  });
  const longestByMonthAndPeriod=new Map<string,PeriodTitleSegment>();
  for(const segment of candidates){
    const key=`${segment.month}:${segment.periodId}`;
    const previous=longestByMonthAndPeriod.get(key);
    const length=segment.endDay-segment.startDay+1;
    const previousLength=previous?previous.endDay-previous.startDay+1:0;
    if(!previous||length>previousLength)longestByMonthAndPeriod.set(key,segment);
  }
  return [...longestByMonthAndPeriod.values()].sort((a,b)=>a.month-b.month||a.startDay-b.startDay||b.priority-a.priority);
}
export function fitPeriodTitle(title:string,availableWidth:number,preferredFontSize:number,minimumFontSize=11) {
  const value=title.trim();
  if(!value||availableWidth<=0||preferredFontSize<=0)return null;
  const averageGlyphWidth=.68;
  const minimum=Math.min(minimumFontSize,preferredFontSize);
  let fontSize=Math.min(preferredFontSize,availableWidth/(value.length*averageGlyphWidth));
  if(fontSize>=minimum)return {text:value,fontSize};
  fontSize=minimum;
  const maxCharacters=Math.floor(availableWidth/(fontSize*averageGlyphWidth));
  if(maxCharacters<4)return null;
  const abbreviated=`${value.slice(0,maxCharacters-1).trimEnd()}…`;
  return {text:abbreviated,fontSize};
}
export function resolvedCellColor(dayKey:string,periodsByDate:Map<string,CalendarPeriod[]>,dayColors:DayColors) {
  return periodsByDate.get(dayKey)?.[0]?.color??dayColors[dayKey]??'#ffffff';
}
export function hasGrayDayMarker(dayColors:DayColors,dayKey:string) {
  return dayColors[dayKey]?.toLowerCase()==='#e4e4e4';
}
export function monthDays(year: number, month: number) {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - ((first.getDay()+6)%7));
  return Array.from({length:42}, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate()+i));
}
export function yearGrid(year: number): CalendarDay[][] {
  return Array.from({ length: 12 }, (_, month) => Array.from({ length: 31 }, (_, index) => {
    const day = index + 1;
    const date = new Date(year, month, day, 12);
    return { month, day, key: dateKey(date), valid: date.getMonth() === month, weekend: date.getDay() === 0 || date.getDay() === 6 };
  }));
}
