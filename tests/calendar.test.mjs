import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPeriodDayMap,
  buildPeriodTitleSegments,
  dateRangeKeys,
  fitPeriodTitle,
  hasGrayDayMarker,
  orderedDateRange,
  readDayColors,
  readEvents,
  readPalette,
  readPeriodLabels,
  resolvedCellColor,
  saveDayColors,
  saveEvents,
  savePalette,
  savePeriodLabels,
  readTasks,
  saveTasks,
  readLegend,
  saveLegend,
  defaultLegend,
  recordSnapshot,
  stepSnapshotHistory,
  zoomTransformAtPointer,
  yearGrid,
} from '../src/calendar.ts';

const period = (values={}) => ({
  id:'p1',user_id:'local-user',title:'VACACIONES',category:'Vacaciones',
  start_date:'2027-02-08',end_date:'2027-02-19',color:'#9bc9e8',priority:0,
  description:'',created_at:'2027-01-01T00:00:00.000Z',updated_at:'2027-01-01T00:00:00.000Z',...values,
});

function useMemoryStorage() {
  const values = new Map();
  globalThis.localStorage = {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
  return values;
}

test('wheel zoom keeps the same sheet point under the pointer', () => {
  const start = { x: -230, y: 112, scale: 0.72 };
  const cursor = { x: 338, y: 427 };
  const before = { x: (cursor.x-start.x)/start.scale, y: (cursor.y-start.y)/start.scale };
  const after = zoomTransformAtPointer(start, 12.4, cursor.x, cursor.y);
  assert.ok(Math.abs((cursor.x-after.x)/after.scale-before.x) < 1e-10);
  assert.ok(Math.abs((cursor.y-after.y)/after.scale-before.y) < 1e-10);
});

test('date ranges include both endpoints and cross month boundaries', () => {
  assert.equal(dateRangeKeys('2027-02-08','2027-02-19').length, 12);
  assert.deepEqual(dateRangeKeys('2027-02-27','2027-03-03'), [
    '2027-02-27','2027-02-28','2027-03-01','2027-03-02','2027-03-03',
  ]);
  assert.deepEqual(dateRangeKeys('2027-03-03','2027-03-01'), []);
});

test('cell coloring covers each inclusive date, including weekends and gray holidays', () => {
  const short = period({id:'short',title:'TRES DÍAS',start_date:'2027-02-08',end_date:'2027-02-10'});
  const twelveDays=period({id:'twelve',title:'DOCE DÍAS',end_date:'2027-02-19'});
  const long = period({id:'long',title:'VEINTE DÍAS',end_date:'2027-02-27',color:'#b9d1ea'});
  const grayDay = '2027-02-15'; // Simula el fondo gris asignado a un feriado.
  useMemoryStorage();
  saveDayColors({[grayDay]:'#e4e4e4'});
  assert.deepEqual(readDayColors(),{[grayDay]:'#e4e4e4'});
  const shortDays=buildPeriodDayMap([short],2027);
  const twelveDayMap=buildPeriodDayMap([twelveDays],2027);
  const longDays=buildPeriodDayMap([long],2027);
  assert.equal([...shortDays.keys()].length,3);
  assert.equal([...twelveDayMap.keys()].length,12);
  assert.equal([...longDays.keys()].length,20);
  assert.equal(shortDays.get('2027-02-08')[0].title,'TRES DÍAS');
  assert.ok(longDays.has('2027-02-13')); // Saturday
  assert.ok(longDays.has('2027-02-14')); // Sunday
  assert.ok(longDays.has(grayDay));
  assert.equal(resolvedCellColor(grayDay,longDays,readDayColors()),'#b9d1ea');
  assert.equal(hasGrayDayMarker(readDayColors(),grayDay),true);
  assert.equal(resolvedCellColor('2027-02-13',new Map(),{}),'#ffffff'); // Saturday remains white.
  assert.equal(hasGrayDayMarker({},'2027-02-13'),false);
});

test('period selection can be dragged in either date order', () => {
  assert.deepEqual(orderedDateRange('2027-03-05','2027-02-25'),{start:'2027-02-25',end:'2027-03-05'});
});

test('overlapping periods remain separately queryable and highest priority controls only cell fill', () => {
  const labels = [
    period({id:'a',title:'VIAJE',start_date:'2027-02-08',end_date:'2027-03-03',color:'#9bc9e8',priority:2}),
    period({id:'b',title:'EXÁMENES',start_date:'2027-02-14',end_date:'2027-02-20',color:'#e5c3a3',priority:8}),
  ];
  const map=buildPeriodDayMap(labels,2027);
  assert.deepEqual(map.get('2027-02-15').map(item=>item.id),['b','a']);
  assert.equal(resolvedCellColor('2027-02-15',map,{}),'#e5c3a3');
  assert.deepEqual(map.get('2027-03-02').map(item=>item.title),['VIAJE']);
});

test('a period crossing month and year appears on both annual sheets', () => {
  const label=period({id:'new-year',title:'AÑO NUEVO',start_date:'2027-12-30',end_date:'2028-01-03'});
  const december=buildPeriodDayMap([label],2027);
  const january=buildPeriodDayMap([label],2028);
  assert.deepEqual([...december.keys()],['2027-12-30','2027-12-31']);
  assert.deepEqual([...january.keys()],['2028-01-01','2028-01-02','2028-01-03']);
});

test('period names get one centered visible segment per month row', () => {
  const travel=period({id:'travel',title:'VACACIONES',start_date:'2027-02-08',end_date:'2027-03-05'});
  const segments=buildPeriodTitleSegments(yearGrid(2027),buildPeriodDayMap([travel],2027));
  assert.deepEqual(segments.map(({periodId,month,startDay,endDay})=>[periodId,month,startDay,endDay]),[
    ['travel',1,8,28],['travel',2,1,5],
  ]);
  // The view centers each title at the midpoint of the corresponding visible cell run.
  assert.equal((segments[0].startDay+segments[0].endDay)/2,18);
  assert.equal((segments[1].startDay+segments[1].endDay)/2,3);
  const spanningYear=period({id:'new-year-title',title:'AÑO NUEVO',start_date:'2027-12-30',end_date:'2028-01-03'});
  assert.deepEqual(buildPeriodTitleSegments(yearGrid(2027),buildPeriodDayMap([spanningYear],2027)).map(({month,startDay,endDay})=>[month,startDay,endDay]),[[11,30,31]]);
  assert.deepEqual(buildPeriodTitleSegments(yearGrid(2028),buildPeriodDayMap([spanningYear],2028)).map(({month,startDay,endDay})=>[month,startDay,endDay]),[[0,1,3]]);
});

test('overlapping period name segments follow cell priority and never overlap each other', () => {
  const low=period({id:'low',title:'PROYECTO LARGO',start_date:'2027-02-08',end_date:'2027-02-20',priority:1});
  const high=period({id:'high',title:'EXÁMENES',start_date:'2027-02-12',end_date:'2027-02-16',priority:7});
  const segments=buildPeriodTitleSegments(yearGrid(2027),buildPeriodDayMap([low,high],2027));
  assert.deepEqual(segments.map(({periodId,startDay,endDay})=>[periodId,startDay,endDay]),[
    ['low',8,11],['high',12,16],
  ]); // Only the longest visible run of the low-priority name is shown once in the month.
  for(let index=1;index<segments.length;index++)assert.ok(segments[index-1].endDay<segments[index].startDay);
});

test('period title fitting reduces size, abbreviates, and hides when the cell span is too narrow', () => {
  const reduced=fitPeriodTitle('VACACIONES',100,20,11);
  assert.equal(reduced.text,'VACACIONES');
  assert.ok(reduced.fontSize<20&&reduced.fontSize>=11);
  assert.deepEqual(fitPeriodTitle('VACACIONES',40,14,11),{text:'VACA…',fontSize:11});
  assert.equal(fitPeriodTitle('VACACIONES',25,14,11),null);
});

test('manual day colors remain stored independently when periods overlap or are removed', () => {
  useMemoryStorage();
  const date='2027-02-08';
  const manual={'2027-02-08':'#f0d2bb'};
  const vacation=period({start_date:date,end_date:'2027-02-12'});
  saveDayColors(manual); savePeriodLabels([vacation]);
  const current=buildPeriodDayMap(readPeriodLabels(),2027);
  assert.equal(resolvedCellColor(date,current,readDayColors()),vacation.color);
  savePeriodLabels([]);
  assert.equal(resolvedCellColor(date,buildPeriodDayMap(readPeriodLabels(),2027),readDayColors()),manual[date]);
  assert.deepEqual(readDayColors(),manual);
});

test('period edits, priority and deletion persist while manual colors survive', () => {
  useMemoryStorage();
  const manual={'2027-02-08':'#f0d2bb'};
  saveDayColors(manual);
  savePeriodLabels([period()]);
  const original=readPeriodLabels()[0];
  const edited={...original,title:'VIAJE',category:'Proyectos',start_date:'2027-02-10',end_date:'2027-03-02',color:'#e5c3a3',priority:9,description:'Ajuste de fechas'};
  savePeriodLabels([edited]);
  assert.deepEqual(readPeriodLabels()[0],edited); // Simula recargar antes de borrar.
  savePeriodLabels([]);
  assert.deepEqual(readPeriodLabels(),[]);
  assert.deepEqual(readDayColors(),manual);
});

test('events, day colors, palette and labels persist in separate local stores', () => {
  useMemoryStorage();
  const events = [{id:'e1',title:'Reunión',date:'2027-02-08',startTime:'09:00',endTime:'10:00',category:'Trabajo',description:'',color:'#dc765a'}];
  const dayColors = {'2027-02-08':'#cce4f5','2027-02-09':'#cce4f5'};
  const labels = [period({id:'p1'})];
  const palette = ['#9bc9e8','#d8e8f4','#e1ebdc','#f1e2d5'];
  assert.deepEqual(readLegend(),defaultLegend);
  const tasks=[{id:'t1',date:'2027-02-08',title:'Preparar viaje',completed:false},{id:'t2',date:'2027-02-08',title:'Reservar hotel',completed:true}];
  const legend=[{id:'l1',name:'Viaje',color:'#9bc9e8'}];
  saveEvents(events); saveDayColors(dayColors); savePeriodLabels(labels); savePalette(palette); saveTasks(tasks); saveLegend(legend);
  assert.deepEqual(readEvents(),events);
  assert.deepEqual(readDayColors(),dayColors);
  assert.deepEqual(readPeriodLabels(),labels);
  assert.deepEqual(readPalette(),palette);
  assert.deepEqual(readTasks(),tasks);
  assert.deepEqual(readLegend(),legend);

  const edited = [{...events[0],title:'Reunión editada'}];
  saveEvents(edited);
  saveEvents([]); // delete; a subsequent read is the state after an application reload
  assert.deepEqual(readEvents(),[]);
  assert.deepEqual(readDayColors(),dayColors);
  assert.deepEqual(readPeriodLabels(),labels);
  assert.deepEqual(readTasks(),tasks);
});

test('undo and redo restore complete snapshots and discard the redo branch after a new edit', () => {
  const history={past:[],future:[],current:null};
  assert.equal(recordSnapshot(history,'paper-0'),false);
  assert.equal(recordSnapshot(history,'paper-1'),true);
  assert.equal(recordSnapshot(history,'paper-2'),true);
  assert.equal(stepSnapshotHistory(history,'undo'),'paper-1');
  assert.equal(stepSnapshotHistory(history,'redo'),'paper-2');
  assert.equal(stepSnapshotHistory(history,'undo'),'paper-1');
  assert.equal(recordSnapshot(history,'paper-branch'),true);
  assert.equal(stepSnapshotHistory(history,'redo'),null);
  assert.equal(stepSnapshotHistory(history,'undo'),'paper-1');
});

test('legacy event storage is read and normalized without losing its event', () => {
  const storage = useMemoryStorage();
  storage.set('dayframe.events.v1', JSON.stringify([{id:'old',title:'Cita',date:'2027-02-08',time:'11:00',color:'#7689b0'}]));
  const [event] = readEvents();
  assert.equal(event.id,'old');
  assert.equal(event.startTime,'11:00');
  assert.equal(event.endTime,'12:00');
  assert.equal(event.title,'Cita');
  saveEvents([event]);
  assert.equal(readEvents()[0].title,'Cita');
  assert.ok(storage.has('dayframe.events.v1'));
  assert.ok(storage.has('dayframe.events.v2'));
});

test('legacy periods migrate to independent entities without losing old data', () => {
  const storage=useMemoryStorage();
  const legacy=[{id:'old-period',name:'VACACIONES',start_date:'2027-02-08',end_date:'2027-02-19',color:'#9bc9e8'}];
  storage.set('dayframe.period-labels.v1',JSON.stringify(legacy));
  const [migrated]=readPeriodLabels();
  assert.deepEqual(Object.keys(migrated).sort(),['category','color','created_at','description','end_date','id','priority','start_date','title','updated_at','user_id'].sort());
  assert.equal(migrated.id,'old-period');
  assert.equal(migrated.title,'VACACIONES');
  assert.equal(migrated.user_id,'local-user');
  assert.equal(migrated.priority,0);
  savePeriodLabels([migrated]);
  assert.equal(JSON.parse(storage.get('dayframe.periods.v2'))[0].title,'VACACIONES');
  assert.equal(storage.has('dayframe.period-labels.v1'),true);
});
