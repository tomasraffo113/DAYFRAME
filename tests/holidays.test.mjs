import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createArgentinaHolidayService, HOLIDAY_CACHE_MAX_AGE_MS, parseLaNacionPage } from '../server/argentina-holidays.mjs';
import { buildHolidayDayMap, holidayCellFill, holidayStatusLabel, holidayTypeLabel, isHolidayVisuallyConfirmed, resolvedCalendarCellFill } from '../src/calendar.ts';

const monthNames=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const sourceRows=[
  ['enero',1,'immovable','Año nuevo'],
  ['febrero',8,'immovable','Carnaval'],['febrero',9,'immovable','Carnaval'],
  ['marzo',24,'immovable','Día Nacional de la Memoria por la Verdad y la Justicia'],['marzo',26,'immovable','Viernes Santo'],
  ['abril',2,'immovable','Día del Veterano y de los Caídos en la Guerra de Malvinas'],
  ['mayo',1,'immovable','Día del Trabajador'],['mayo',25,'immovable','Día de la Revolución de Mayo'],
  ['junio',17,'transferable','Paso a la Inmortalidad del General Martín Miguel de Güemes'],['junio',20,'immovable','Paso a la Inmortalidad del General Manuel Belgrano'],
  ['julio',9,'immovable','Día de la Independencia'],
  ['agosto',17,'transferable','Paso a la Inmortalidad del General José de San Martín'],
  ['octubre',12,'transferable','Día del Respeto a la Diversidad Cultural'],
  ['noviembre',20,'transferable','Día de la Soberanía Nacional'],
  ['diciembre',8,'immovable','Día de la Inmaculada Concepción de María'],['diciembre',25,'immovable','Navidad'],
];
function sourceFixture(year=2027) {
  return monthNames.map(month=>{
    const rows=sourceRows.filter(item=>item[0]===month).map(([,day,type,name])=>`<li><span class="--${type}">${day}</span><h4 class="com-text">${name}</h4></li>`).join('');
    return `<section><h3><a href="/feriados/${year}/${month}/">${month[0].toUpperCase()}${month.slice(1)}</a></h3><ul class="holidays-list">${rows}</ul></section>`;
  }).join('');
}

test('La Nación records are normalized into dates, types, statuses, and legal movements',()=>{
  const items=parseLaNacionPage(sourceFixture(),2027,'2026-12-19T12:00:00.000Z');
  const map=buildHolidayDayMap(items);
  assert.equal(items.length,17); // 16 national dates plus the legal Jueves Santo non-working day.
  assert.equal(map.get('2027-06-21')?.[0].type,'national_transferred');
  assert.equal(map.get('2027-06-21')?.[0].original_date,'2027-06-17');
  assert.equal(map.get('2027-08-16')?.[0].original_date,'2027-08-17');
  assert.equal(map.get('2027-10-11')?.[0].original_date,'2027-10-12');
  const pending=map.get('2027-11-20')?.[0];
  assert.equal(pending?.status,'pending');
  assert.equal(pending?.type,'national_transferable');
  assert.equal(isHolidayVisuallyConfirmed(pending),false);
  assert.equal(holidayCellFill(pending),null); // Pending never looks like a confirmed holiday.
  assert.equal(map.get('2027-03-25')?.[0].type,'non_working');
  assert.equal(holidayTypeLabel(map.get('2027-03-25')[0].type),'Día no laborable');
  assert.equal(holidayStatusLabel(map.get('2027-03-25')[0].status),'Confirmado');
});

test('holiday fills stay separate from periods and manual cell colors',()=>{
  const items=parseLaNacionPage(sourceFixture(),2027);
  const goodFriday=items.find(item=>item.date==='2027-03-26');
  const pending=items.find(item=>item.date==='2027-11-20');
  assert.equal(resolvedCalendarCellFill('2027-03-26',new Map(),{},[goodFriday],true),'#e9e9e9');
  assert.equal(resolvedCalendarCellFill('2027-03-26',new Map(),{},[goodFriday],false),null);
  assert.equal(resolvedCalendarCellFill('2027-11-20',new Map(),{},[pending],true),null);
  const key='2027-03-26';
  const manualColor={[key]:'#b7d2e7'};
  assert.equal(resolvedCalendarCellFill(key,new Map(),manualColor,[goodFriday],true),'#b7d2e7');
  const period={id:'period',user_id:'local-user',title:'Viaje',category:'Personal',start_date:key,end_date:key,color:'#e2c7a4',priority:1,description:'',created_at:'2027-01-01',updated_at:'2027-01-01'};
  const periodMap=new Map([[key,[period]]]);
  assert.equal(resolvedCalendarCellFill(key,periodMap,manualColor,[goodFriday],true),'#e2c7a4');
});

test('incomplete source pages are rejected before replacing valid cached holidays',()=>{
  assert.throws(()=>parseLaNacionPage('<html><h3>solo un mes</h3></html>',2027),/12 meses completos/);
  const html=sourceFixture().replace(/<li>[\s\S]*?<\/li>/g,'');
  assert.throws(()=>parseLaNacionPage(html,2027),/incompleta/);
});

test('unexpected dates from the primary source stay pending until an official rule agrees',()=>{
  const changed=sourceFixture().replace('<span class="--immovable">1</span><h4 class="com-text">Año nuevo</h4>','<span class="--immovable">2</span><h4 class="com-text">Año nuevo</h4>');
  const items=parseLaNacionPage(changed,2027);
  const record=items.find(item=>item.name==='Año nuevo');
  assert.equal(record?.date,'2027-01-02');
  assert.equal(record?.status,'pending');
  assert.equal(holidayCellFill(record),null);
  assert.match(record?.description??'',/no coincide con la prevista por la Ley 27\.399/);
});

test('holiday service caches by year and makes no second request inside 24 hours',async()=>{
  const cacheDirectory=await mkdtemp(join(tmpdir(),'dayframe-holiday-cache-'));
  try {
    let clock=Date.parse('2026-12-19T12:00:00.000Z');
    let requests=0;
    const service=createArgentinaHolidayService({cacheDirectory,now:()=>clock,fetchImpl:async()=>{requests+=1;return {ok:true,status:200,text:async()=>sourceFixture()};}});
    const first=await service.getYear(2027);
    clock+=HOLIDAY_CACHE_MAX_AGE_MS-1000;
    const second=await service.getYear(2027);
    assert.equal(requests,1);
    assert.equal(first.updated_at,second.updated_at);
    assert.equal(second.items.length,17);
  } finally { await rm(cacheDirectory,{recursive:true,force:true}); }
});

test('service keeps the last valid year data if refresh fails or becomes incomplete',async()=>{
  const cacheDirectory=await mkdtemp(join(tmpdir(),'dayframe-holiday-stale-'));
  try {
    let clock=Date.parse('2026-12-19T12:00:00.000Z');
    let html=sourceFixture();
    let fail=false;
    const service=createArgentinaHolidayService({cacheDirectory,now:()=>clock,fetchImpl:async()=>{
      if(fail)throw new Error('sin conexión');
      return {ok:true,status:200,text:async()=>html};
    }});
    const valid=await service.getYear(2027);
    clock+=HOLIDAY_CACHE_MAX_AGE_MS+1;
    fail=true;
    const stale=await service.getYear(2027);
    assert.equal(stale.items.length,valid.items.length);
    assert.equal(stale.updated_at,valid.updated_at);
    assert.match(stale.refresh_error,/sin conexión/);
    clock+=HOLIDAY_CACHE_MAX_AGE_MS+1;
    fail=false;
    html='<html><p>not a complete calendar</p></html>';
    const incomplete=await service.getYear(2027);
    assert.equal(incomplete.items.length,valid.items.length);
    assert.equal(incomplete.updated_at,valid.updated_at);
    assert.match(incomplete.refresh_error,/12 meses completos/);
  } finally { await rm(cacheDirectory,{recursive:true,force:true}); }
});

test('failed first fetch returns an error and does not fabricate calendar data',async()=>{
  const cacheDirectory=await mkdtemp(join(tmpdir(),'dayframe-holiday-empty-'));
  try {
    const service=createArgentinaHolidayService({cacheDirectory,fetchImpl:async()=>({ok:false,status:503,text:async()=>''})});
    await assert.rejects(service.getYear(2028),/HTTP 503/);
  } finally { await rm(cacheDirectory,{recursive:true,force:true}); }
});

test('a failed first fetch is also rate limited for the full 24-hour interval',async()=>{
  const cacheDirectory=await mkdtemp(join(tmpdir(),'dayframe-holiday-retry-'));
  try {
    let clock=Date.parse('2026-12-19T12:00:00.000Z');
    let requests=0;
    const makeService=()=>createArgentinaHolidayService({cacheDirectory,now:()=>clock,fetchImpl:async()=>{requests+=1;throw new Error('offline');}});
    const service=makeService();
    await assert.rejects(service.getYear(2028),/offline/);
    await assert.rejects(service.getYear(2028),/offline/);
    assert.equal(requests,1);
    const restartedService=makeService();
    await assert.rejects(restartedService.getYear(2028),/offline/);
    assert.equal(requests,1); // The failed-attempt timestamp survives a server restart.
    clock+=HOLIDAY_CACHE_MAX_AGE_MS+1;
    await assert.rejects(restartedService.getYear(2028),/offline/);
    assert.equal(requests,2);
  } finally { await rm(cacheDirectory,{recursive:true,force:true}); }
});
