import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildHolidayDayMap, buildPeriodDayMap, buildPeriodTitleSegments, colors, dateKey, dateRangeKeys, defaultPalette, fitHolidayAnnotation, fitPeriodTitle, hasGrayDayMarker, orderedDateRange, readDayColors, readEvents, readHolidaysEnabled, readLegend, readPalette, readPeriodLabels, readTasks, recordSnapshot, resolvedCalendarCellFill, saveDayColors, saveEvents, saveHolidaysEnabled, saveLegend, savePalette, savePeriodLabels, saveTasks, stepSnapshotHistory, yearGrid, zoomTransformAtPointer, type CalendarDay, type DayColors, type EventCategory, type EventItem, type HolidayRecord, type HolidayResponse, type LegendItem, type PeriodLabel, type SnapshotHistory, type TaskItem } from './calendar';

const SHEET_W = 1600;
const SHEET_H = 1040;
const GRID_X = 116;
const GRID_Y = 140;
const GRID_W = 1430;
const ROW_H = 71;
const CELL_W = GRID_W / 31;
const MONTHS = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const CATEGORIES: EventCategory[] = ['Trabajo','Personal','Salud','Estudio','Otro'];
type Transform = { x: number; y: number; scale: number };
type EventDraft = Omit<EventItem, 'id'>;
type PeriodDraft = Omit<PeriodLabel, 'id'>;
type PeriodPreview = { kind:'create'; start:string; end:string };
type PeriodGesture = { kind:'create'; pointerId:number; start:string; end:string; edgeArmed:boolean };
const initialTransform: Transform = { x: 0, y: 0, scale: 1 };
const PERIOD_PREVIEW_ID = '__period_preview__';
const makeDate = (year: number, month: number, day: number) => new Date(year, month, day, 12);
const newDraft = (date: string): EventDraft => ({ title:'', date, startTime:'09:00', endTime:'10:00', category:'Personal', description:'', color:colors[0] });
const newPeriodDraft = (date: string): PeriodDraft => ({ user_id:'local-user', title:'', category:'Otro', start_date:date, end_date:date, color:defaultPalette[0], priority:0, description:'', created_at:'', updated_at:'' });

function getCellAt(point: { x: number; y: number }, year: number): CalendarDay | null {
  const col = Math.floor((point.x - GRID_X) / CELL_W);
  const row = Math.floor((point.y - GRID_Y) / ROW_H);
  if (col < 0 || col > 30 || row < 0 || row > 11) return null;
  const date = makeDate(year, row, col + 1);
  if (date.getMonth() !== row) return null;
  return { month:row, day:col+1, key:dateKey(date), valid:true, weekend:date.getDay()===0||date.getDay()===6 };
}

function App() {
  const viewportRef = useRef<HTMLElement>(null);
  const transformRef = useRef<Transform>(initialTransform);
  const targetRef = useRef<Transform>(initialTransform);
  const rafRef = useRef<number | null>(null);
  const dragRef = useRef<{ pointerId:number; pointerX:number; pointerY:number; originX:number; originY:number; moved:boolean; captured:boolean } | null>(null);
  const gestureRef = useRef<PeriodGesture | null>(null);
  const periodDrawModeRef = useRef(false);
  const touchPointsRef = useRef(new Map<number,{x:number;y:number}>());
  const pinchRef = useRef<{ids:[number,number];distance:number;scale:number;anchorX:number;anchorY:number}|null>(null);
  const viewportSizeRef = useRef<{width:number;height:number}|null>(null);
  const fitScaleRef = useRef(1);
  const dataHistoryRef = useRef<SnapshotHistory>({past:[],future:[],current:null});
  const suppressClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number|null>(null);
  const [transform, setTransform] = useState(initialTransform);
  const [year, setYear] = useState(2027);
  const [events, setEvents] = useState<EventItem[]>(readEvents);
  const [tasks, setTasks] = useState<TaskItem[]>(readTasks);
  const [dayColors, setDayColors] = useState<DayColors>(readDayColors);
  const [periodLabels, setPeriodLabels] = useState<PeriodLabel[]>(readPeriodLabels);
  const [palette, setPalette] = useState<string[]>(readPalette);
  const [legendEntries, setLegendEntries] = useState<LegendItem[]>(readLegend);
  const [holidaysEnabled, setHolidaysEnabled] = useState(readHolidaysEnabled);
  const [holidayData, setHolidayData] = useState<HolidayRecord[]>([]);
  const [holidayResponse, setHolidayResponse] = useState<HolidayResponse|null>(null);
  const [holidayLoading, setHolidayLoading] = useState(false);
  const [holidayError, setHolidayError] = useState('');
  const [historyTick, setHistoryTick] = useState(0);
  const [focused, setFocused] = useState<CalendarDay | null>(null);
  const [rangeAnchor, setRangeAnchor] = useState<string | null>(null);
  const [rangeSelection, setRangeSelection] = useState<{start:string;end:string}|null>(null);
  const [colorDialogOpen, setColorDialogOpen] = useState(false);
  const [colorDraft, setColorDraft] = useState(defaultPalette[0]);
  const [periodDialogOpen, setPeriodDialogOpen] = useState(false);
  const [periodEditingId, setPeriodEditingId] = useState<string | null>(null);
  const [periodDraft, setPeriodDraft] = useState<PeriodDraft>(newPeriodDraft('2027-01-01'));
  const [periodFormOpen, setPeriodFormOpen] = useState(false);
  const [periodDrawMode, setPeriodDrawMode] = useState(false);
  const [periodPreview, setPeriodPreview] = useState<PeriodPreview | null>(null);
  const [selectedPeriodId, setSelectedPeriodId] = useState<string | null>(null);
  const [periodFilterDate, setPeriodFilterDate] = useState<string | null>(null);
  const [periodError, setPeriodError] = useState('');
  const [contextMenu, setContextMenu] = useState<{x:number;y:number;cell:CalendarDay}|null>(null);
  const [taskTitle, setTaskTitle] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<EventDraft>(newDraft('2027-01-01'));
  const [formError, setFormError] = useState('');
  const [fitScale, setFitScale] = useState(1);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const resize = () => {
      const width=viewport.clientWidth, height=viewport.clientHeight;
      const fit=Math.min((width-24)/SHEET_W,(height-24)/SHEET_H);
      const previousFit=fitScaleRef.current;
      const previous=transformRef.current;
      const oldSize=viewportSizeRef.current;
      const zoomLevel=previous.scale/previousFit;
      const scale=Math.min(18,Math.max(fit*.82,fit*zoomLevel));
      const worldX=oldSize?(oldSize.width/2-previous.x)/previous.scale:SHEET_W/2;
      const worldY=oldSize?(oldSize.height/2-previous.y)/previous.scale:SHEET_H/2;
      const next: Transform = { x:width/2-worldX*scale, y:height/2-worldY*scale, scale };
      viewportSizeRef.current={width,height}; fitScaleRef.current=fit;
      if (rafRef.current!==null) { cancelAnimationFrame(rafRef.current); rafRef.current=null; }
      setFitScale(fit);
      transformRef.current = next;
      targetRef.current = next;
      setTransform(next);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  useEffect(() => { saveEvents(events); }, [events]);
  useEffect(() => { saveTasks(tasks); }, [tasks]);
  useEffect(() => { saveDayColors(dayColors); }, [dayColors]);
  useEffect(() => { savePeriodLabels(periodLabels); }, [periodLabels]);
  useEffect(() => { savePalette(palette); }, [palette]);
  useEffect(() => { saveLegend(legendEntries); }, [legendEntries]);
  useEffect(() => { saveHolidaysEnabled(holidaysEnabled); }, [holidaysEnabled]);
  useEffect(() => {
    if (!holidaysEnabled) return;
    const controller=new AbortController();
    const load=()=>{
      setHolidayLoading(true);
      setHolidayError('');
      fetch(`/api/holidays/${year}`,{signal:controller.signal,headers:{accept:'application/json'}})
        .then(async response=>{
          const value=await response.json() as HolidayResponse|{error?:string};
          if(!response.ok)throw new Error('error' in value&&value.error?value.error:`No se pudieron cargar los feriados (${response.status}).`);
          return value as HolidayResponse;
        })
        .then(value=>{
          if(value.year!==year||!Array.isArray(value.items))throw new Error('La respuesta de feriados está incompleta.');
          setHolidayData(value.items);
          setHolidayResponse(value);
          if(value.refresh_error)setHolidayError(`Se conservaron los últimos datos válidos. No se pudo actualizar: ${value.refresh_error}`);
        })
        .catch(error=>{if(!controller.signal.aborted)setHolidayError(error instanceof Error?error.message:'No se pudieron cargar los feriados.');})
        .finally(()=>{if(!controller.signal.aborted)setHolidayLoading(false);});
    };
    load();
    const refreshTimer=window.setInterval(load,60*60*1000);
    return ()=>{window.clearInterval(refreshTimer);controller.abort();};
  },[holidaysEnabled,year]);

  const dataSnapshot = useMemo(()=>JSON.stringify({events,tasks,dayColors,periodLabels,palette,legendEntries}),[events,tasks,dayColors,periodLabels,palette,legendEntries]);
  useEffect(()=>{
    const history=dataHistoryRef.current;
    if (recordSnapshot(history,dataSnapshot)) setHistoryTick(value=>value+1);
  },[dataSnapshot]);
  const restoreDataSnapshot = useCallback((snapshot:string) => {
    const data=JSON.parse(snapshot) as {events:EventItem[];tasks:TaskItem[];dayColors:DayColors;periodLabels:PeriodLabel[];palette:string[];legendEntries:LegendItem[]};
    setEvents(data.events); setTasks(data.tasks); setDayColors(data.dayColors); setPeriodLabels(data.periodLabels); setPalette(data.palette); setLegendEntries(data.legendEntries);
  },[]);
  const undo = useCallback(() => {
    const history=dataHistoryRef.current;
    const previous=stepSnapshotHistory(history,'undo');
    if (!previous) return;
    restoreDataSnapshot(previous); setHistoryTick(value=>value+1);
  },[restoreDataSnapshot]);
  const redo = useCallback(() => {
    const history=dataHistoryRef.current;
    const next=stepSnapshotHistory(history,'redo');
    if (!next) return;
    restoreDataSnapshot(next); setHistoryTick(value=>value+1);
  },[restoreDataSnapshot]);
  const canUndo=historyTick>=0&&dataHistoryRef.current.past.length>0;
  const canRedo=historyTick>=0&&dataHistoryRef.current.future.length>0;

  const days = useMemo(() => yearGrid(year), [year]);
  const holidaysByDate = useMemo(() => buildHolidayDayMap(holidayData), [holidayData]);
  const eventsByDate = useMemo(() => {
    const map = new Map<string, EventItem[]>();
    for (const item of events) map.set(item.date, [...(map.get(item.date) ?? []), item]);
    return map;
  }, [events]);
  const renderedPeriods = useMemo(() => {
    if (!periodPreview) return periodLabels;
    const start_date=periodFormOpen?periodDraft.start_date:periodPreview.start;
    const end_date=periodFormOpen?periodDraft.end_date:periodPreview.end;
    if (!start_date||!end_date||start_date>end_date) return periodLabels;
    const preview:PeriodLabel={
      ...(periodEditingId?periodLabels.find(item=>item.id===periodEditingId):undefined),
      ...periodDraft,
      id:periodEditingId??PERIOD_PREVIEW_ID,
      title:periodFormOpen?(periodDraft.title||'NUEVO PERÍODO'):'NUEVO PERÍODO',
      start_date,end_date,
      color:periodDraft.color||palette[0]||defaultPalette[0],
      priority:periodFormOpen?periodDraft.priority:Number.MAX_SAFE_INTEGER,
      created_at:periodDraft.created_at||new Date(0).toISOString(),
      updated_at:periodDraft.updated_at||new Date(0).toISOString(),
    };
    return periodEditingId?periodLabels.map(item=>item.id===periodEditingId?preview:item):[...periodLabels,preview];
  },[periodLabels,periodPreview,periodFormOpen,periodDraft,palette,periodEditingId]);
  const periodsByDate = useMemo(() => buildPeriodDayMap(renderedPeriods,year), [renderedPeriods,year]);
  const periodTitleSegments = useMemo(() => buildPeriodTitleSegments(days,periodsByDate), [days,periodsByDate]);
  const selectedKeys = useMemo(() => rangeSelection?dateRangeKeys(rangeSelection.start,rangeSelection.end):focused?[focused.key]:[], [rangeSelection,focused]);
  const selectedKeySet = useMemo(() => new Set(rangeSelection?selectedKeys:[]), [rangeSelection,selectedKeys]);
  const updateFocused = useCallback((t: Transform, px: number, py: number) => {
    const value = getCellAt({ x:(px-t.x)/t.scale, y:(py-t.y)/t.scale }, year);
    setFocused(value);
  }, [year]);
  const animateTransformTo = useCallback((goal:Transform) => {
    targetRef.current=goal;
    if (rafRef.current!==null) return;
    const animate=()=>{
      const current=transformRef.current, target=targetRef.current;
      const next={x:current.x+(target.x-current.x)*.22,y:current.y+(target.y-current.y)*.22,scale:current.scale+(target.scale-current.scale)*.22};
      const settled=Math.abs(target.scale-next.scale)<.001&&Math.abs(target.x-next.x)<.1&&Math.abs(target.y-next.y)<.1;
      const result=settled?target:next;
      transformRef.current=result; setTransform(result);
      if (settled) rafRef.current=null; else rafRef.current=requestAnimationFrame(animate);
    };
    rafRef.current=requestAnimationFrame(animate);
  },[]);
  const stopTransformAnimation = () => {
    if (rafRef.current!==null) { cancelAnimationFrame(rafRef.current); rafRef.current=null; }
    targetRef.current=transformRef.current;
  };

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (periodDrawModeRef.current||gestureRef.current||dragRef.current) { event.preventDefault(); return; }
      if ((event.target as HTMLElement).closest('[data-no-zoom]')) return;
      if ((event.target as HTMLElement).closest('[data-scrollable]')) return;
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const px = event.clientX-rect.left;
      const py = event.clientY-rect.top;
      const target = targetRef.current;
      const nextScale = Math.min(18, Math.max(fitScale*.82, target.scale*Math.exp(-event.deltaY*.00115)));
      targetRef.current = zoomTransformAtPointer(target,nextScale,px,py);
      updateFocused(targetRef.current, px, py);
      animateTransformTo(targetRef.current);
    };
    viewport.addEventListener('wheel', onWheel, { passive:false });
    return () => { viewport.removeEventListener('wheel', onWheel); if (rafRef.current!==null) cancelAnimationFrame(rafRef.current); };
  }, [fitScale, updateFocused, animateTransformTo]);

  const openCreate = (cell: CalendarDay) => {
    setFocused(cell);
    setEditingId(null);
    setDraft(newDraft(cell.key));
    setFormError('');
    setModalOpen(true);
  };
  const openEdit = (item: EventItem) => {
    setEditingId(item.id);
    setDraft({ title:item.title, date:item.date, startTime:item.startTime, endTime:item.endTime, category:item.category, description:item.description, color:item.color });
    setFormError('');
    setModalOpen(true);
  };
  const cellScreenPoint = (clientX: number, clientY: number) => {
    const rect = viewportRef.current!.getBoundingClientRect();
    return { x:(clientX-rect.left-transform.x)/transform.scale, y:(clientY-rect.top-transform.y)/transform.scale };
  };
  const cellAtClientPoint = (clientX:number,clientY:number) => {
    const viewport=viewportRef.current;
    if (!viewport||transformRef.current.scale<=0) return null;
    const rect=viewport.getBoundingClientRect();
    const current=transformRef.current;
    return getCellAt({x:(clientX-rect.left-current.x)/current.scale,y:(clientY-rect.top-current.y)/current.scale},year);
  };
  const returnAnnualView = () => {
    const viewport=viewportRef.current;
    if (!viewport) return;
    const scale=fitScaleRef.current;
    animateTransformTo({x:(viewport.clientWidth-SHEET_W*scale)/2,y:(viewport.clientHeight-SHEET_H*scale)/2,scale});
  };
  const openDailyView = (cell:CalendarDay) => {
    setFocused(cell); setContextMenu(null);
    const viewport=viewportRef.current;
    if (!viewport) return;
    const scale=Math.min(18,Math.max(fitScale*.82,fitScale*6.5));
    const centerX=viewport.clientWidth/2, centerY=viewport.clientHeight/2;
    const worldX=GRID_X+(cell.day-.5)*CELL_W, worldY=GRID_Y+(cell.month+.5)*ROW_H;
    animateTransformTo({x:centerX-worldX*scale,y:centerY-worldY*scale,scale});
  };
  const onContextMenu = (event: React.MouseEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('input,textarea,select,button,a,[data-no-zoom]')) return;
    if (periodDrawModeRef.current) cancelPeriodDrawing();
    const cell = getCellAt(cellScreenPoint(event.clientX,event.clientY),year);
    if (!cell) return;
    event.preventDefault();
    const viewport=viewportRef.current;
    if (!viewport) return;
    const rect=viewport.getBoundingClientRect();
    setFocused(cell);
    setContextMenu({x:Math.min(rect.width-190,Math.max(8,event.clientX-rect.left)),y:Math.min(rect.height-150,Math.max(8,event.clientY-rect.top)),cell});
  };
  const cancelPeriodDrawing = () => {
    periodDrawModeRef.current=false;
    gestureRef.current=null;
    setPeriodDrawMode(false);
    setPeriodPreview(null);
    setPeriodEditingId(null);
    setPeriodDialogOpen(true);
    viewportRef.current?.classList.remove('is-period-drawing-active');
  };
  const suppressNextClick = () => {
    suppressClickRef.current=true;
    if (suppressClickTimerRef.current!==null) window.clearTimeout(suppressClickTimerRef.current);
    suppressClickTimerRef.current=window.setTimeout(()=>{suppressClickRef.current=false;suppressClickTimerRef.current=null;},0);
  };
  const onPointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button!==0) return;
    const target=event.target instanceof Element?event.target:null;
    if (periodDrawModeRef.current) {
      const cell=cellAtClientPoint(event.clientX,event.clientY);
      if (!cell) { cancelPeriodDrawing(); return; }
      stopTransformAnimation();
      event.preventDefault();
      setFocused(cell);
      setRangeSelection(null);
      if (!periodEditingId) setSelectedPeriodId(null);
      if (!periodEditingId) setPeriodDraft({...newPeriodDraft(cell.key),priority:periodLabels.reduce((max,item)=>Math.max(max,item.priority),-1)+1,color:palette[0]??defaultPalette[0]});
      gestureRef.current={kind:'create',pointerId:event.pointerId,start:cell.key,end:cell.key,edgeArmed:true};
      setPeriodPreview({kind:'create',start:cell.key,end:cell.key});
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.classList.add('is-period-drawing-active');
      return;
    }
    if (target?.closest('.paper-context-menu')) return;
    if (contextMenu) setContextMenu(null);
    if (target?.closest('input,textarea,select,button,[data-no-zoom],[data-scrollable],.daily-paper,.feature-backdrop,.modal-backdrop')) return;
    if (event.pointerType==='touch') {
      const points=touchPointsRef.current;
      points.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if (points.size>=2) {
        const ids=[...points.keys()].slice(-2) as [number,number];
        const first=points.get(ids[0])!,second=points.get(ids[1])!;
        const rect=event.currentTarget.getBoundingClientRect();
        const midpoint={x:(first.x+second.x)/2-rect.left,y:(first.y+second.y)/2-rect.top};
        const current=transformRef.current;
        pinchRef.current={ids,distance:Math.max(1,Math.hypot(first.x-second.x,first.y-second.y)),scale:current.scale,anchorX:(midpoint.x-current.x)/current.scale,anchorY:(midpoint.y-current.y)/current.scale};
        stopTransformAnimation();
        dragRef.current=null;
        for (const id of ids) { try { event.currentTarget.setPointerCapture(id); } catch {} }
        event.currentTarget.classList.add('is-pinch-zooming');
        event.preventDefault();
        return;
      }
    }
    stopTransformAnimation();
    dragRef.current = { pointerId:event.pointerId, pointerX:event.clientX, pointerY:event.clientY, originX:transformRef.current.x, originY:transformRef.current.y, moved:false, captured:false };
  };
  const onPointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const gesture=gestureRef.current;
    if (gesture&&gesture.pointerId===event.pointerId) {
      event.preventDefault();
      const cell=cellAtClientPoint(event.clientX,event.clientY);
      if (!cell) {
        const world=cellScreenPoint(event.clientX,event.clientY);
        const insideColumns=world.x>=GRID_X&&world.x<=GRID_X+GRID_W;
        const below=world.y>GRID_Y+12*ROW_H;
        const above=world.y<GRID_Y;
        if (insideColumns&&gesture.edgeArmed&&(below||above)) {
          const nextYear=year+(below?1:-1);
          if (nextYear>=1900&&nextYear<=2200) {
            setYear(nextYear);
            gestureRef.current={...gesture,edgeArmed:false};
          }
        }
        return;
      }
      if (gesture.kind==='create') {
        const next={...gesture,end:cell.key};
        gestureRef.current=next;
        setPeriodPreview({kind:'create',...orderedDateRange(gesture.start,cell.key)});
        if (!gesture.edgeArmed) gestureRef.current={...next,edgeArmed:true};
      }
      return;
    }
    if (event.pointerType==='touch'&&touchPointsRef.current.has(event.pointerId)) {
      touchPointsRef.current.set(event.pointerId,{x:event.clientX,y:event.clientY});
      const pinch=pinchRef.current;
      if (pinch) {
        const first=touchPointsRef.current.get(pinch.ids[0]),second=touchPointsRef.current.get(pinch.ids[1]);
        if (first&&second) {
          const rect=event.currentTarget.getBoundingClientRect();
          const midpoint={x:(first.x+second.x)/2-rect.left,y:(first.y+second.y)/2-rect.top};
          const distance=Math.max(1,Math.hypot(first.x-second.x,first.y-second.y));
          const scale=Math.min(18,Math.max(fitScale*.82,pinch.scale*distance/pinch.distance));
          const next={x:midpoint.x-pinch.anchorX*scale,y:midpoint.y-pinch.anchorY*scale,scale};
          transformRef.current=next; targetRef.current=next; setTransform(next); updateFocused(next,midpoint.x,midpoint.y);
          event.preventDefault();
        }
        return;
      }
    }
    const drag = dragRef.current;
    if (!drag || drag.pointerId!==event.pointerId) return;
    const dx=event.clientX-drag.pointerX, dy=event.clientY-drag.pointerY;
    if (Math.abs(dx)+Math.abs(dy)>3) drag.moved=true;
    if (drag.moved&&!drag.captured) { event.currentTarget.setPointerCapture(event.pointerId); drag.captured=true; event.currentTarget.classList.add('is-dragging'); }
    if (!drag.moved) return;
    const next={...transformRef.current,x:drag.originX+dx,y:drag.originY+dy};
    transformRef.current=next; targetRef.current=next; setTransform(next);
  };
  const onPointerUp = (event: React.PointerEvent<HTMLElement>) => {
    const gesture=gestureRef.current;
    if (gesture&&gesture.pointerId===event.pointerId) {
      event.preventDefault();
      gestureRef.current=null;
      suppressNextClick();
      event.currentTarget.classList.remove('is-period-drawing-active');
      if (gesture.kind==='create') {
        periodDrawModeRef.current=false;
        setPeriodDrawMode(false);
        const {start,end}=orderedDateRange(gesture.start,gesture.end);
        if (periodEditingId) setPeriodDraft(current=>({...current,start_date:start,end_date:end}));
        else setPeriodDraft({...newPeriodDraft(start),start_date:start,end_date:end,priority:periodLabels.reduce((max,item)=>Math.max(max,item.priority),-1)+1,color:palette[0]??defaultPalette[0]});
        setPeriodError(''); setPeriodFormOpen(true); setPeriodDialogOpen(true);
        setPeriodPreview({kind:'create',start,end});
      }
      return;
    }
    if (touchPointsRef.current.has(event.pointerId)) {
      touchPointsRef.current.delete(event.pointerId);
      if (pinchRef.current) {
        const remaining=[...touchPointsRef.current.entries()][0];
        pinchRef.current=null; event.currentTarget.classList.remove('is-pinch-zooming');
        if (remaining) {
          const [pointerId,point]=remaining;
          dragRef.current={pointerId,pointerX:point.x,pointerY:point.y,originX:transformRef.current.x,originY:transformRef.current.y,moved:false,captured:true};
          try { event.currentTarget.setPointerCapture(pointerId); } catch {}
        }
        suppressNextClick();
        return;
      }
    }
    const drag=dragRef.current;
    if (!drag || drag.pointerId!==event.pointerId) return;
    if (drag.moved) suppressNextClick();
    dragRef.current=null;
    event.currentTarget.classList.remove('is-dragging');
  };
  const onPointerCancel = (event: React.PointerEvent<HTMLElement>) => {
    const gesture=gestureRef.current;
    if (gesture&&gesture.pointerId===event.pointerId) {
      gestureRef.current=null; suppressClickRef.current=false;
      event.currentTarget.classList.remove('is-period-drawing-active');
      if (gesture.kind==='create') { periodDrawModeRef.current=false; setPeriodDrawMode(false); }
      setPeriodPreview(null);
      return;
    }
    onPointerUp(event);
  };
  const onClickCapture = (event: React.MouseEvent<HTMLElement>) => {
    if (suppressClickRef.current) { suppressClickRef.current=false; if(suppressClickTimerRef.current!==null)window.clearTimeout(suppressClickTimerRef.current); suppressClickTimerRef.current=null; event.stopPropagation(); }
  };

  const selectCell = (cell: CalendarDay, extendRange = false) => {
    setFocused(cell);
    if (extendRange) {
      const anchor=rangeAnchor??focused?.key??cell.key;
      setRangeAnchor(anchor);
      setRangeSelection({start:anchor<cell.key?anchor:cell.key,end:anchor<cell.key?cell.key:anchor});
    } else {
      setRangeAnchor(cell.key);
      setRangeSelection(null);
    }
  };
  const openFocusedCreate = () => { if (focused) openCreate(focused); };
  const onCellKeyDown = (event: React.KeyboardEvent<SVGRectElement>, cell: CalendarDay) => {
    if (event.key==='Enter'||event.key===' ') { event.preventDefault(); openCreate(cell); }
    else if (event.key.toLowerCase()==='c') { event.preventDefault(); selectCell(cell); setColorDraft(dayColors[cell.key]??palette[0]??defaultPalette[0]); setColorDialogOpen(true); }
  };
  const closeModal = () => { setModalOpen(false); setEditingId(null); setFormError(''); };
  const saveEvent = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft.title.trim() || !draft.date) return;
    if (draft.endTime <= draft.startTime) { setFormError('La hora de finalización debe ser posterior al inicio.'); return; }
    if (editingId) setEvents(prev=>prev.map(item=>item.id===editingId?{...draft,id:editingId,title:draft.title.trim()}:item));
    else setEvents(prev=>[...prev,{...draft,id:crypto.randomUUID(),title:draft.title.trim()}]);
    setModalOpen(false); setEditingId(null); setFormError('');
  };
  const deleteEvent = (id: string) => setEvents(prev=>prev.filter(item=>item.id!==id));
  const openColorDialog = () => {
    if (!focused) return;
    const initial=dayColors[focused.key]??palette[0]??defaultPalette[0];
    setColorDraft(initial);
    setColorDialogOpen(true);
  };
  const applyDayColor = () => {
    if (!selectedKeys.length) return;
    setDayColors(prev=>Object.fromEntries([...Object.entries(prev),...selectedKeys.map(key=>[key,colorDraft])])) ;
    setRangeSelection(null);
    setColorDialogOpen(false);
  };
  const clearDayColor = () => {
    setDayColors(prev=>{ const next={...prev}; for (const key of selectedKeys) delete next[key]; return next; });
    setRangeSelection(null);
    setColorDialogOpen(false);
  };
  const customizeColor = (value: string) => {
    setColorDraft(value);
    setPalette(prev=>prev.includes(value)?prev:[...prev.slice(0,7),value]);
  };
  const openPeriodManager = (date:string|null=null) => { setPeriodEditingId(null); setPeriodFormOpen(false); setPeriodError(''); setPeriodFilterDate(date); setPeriodDialogOpen(true); };
  const startPeriodDrawing = (editingId:string|null=null) => {
    setPeriodDialogOpen(false); setPeriodFormOpen(false); setPeriodEditingId(editingId); setPeriodPreview(null); setRangeSelection(null);
    setSelectedPeriodId(editingId);
    periodDrawModeRef.current=true; setPeriodDrawMode(true);
  };
  const newPeriod = () => {
    const start=focused?.key??`${year}-01-01`;
    setSelectedPeriodId(null);
    setPeriodEditingId(null); setPeriodDraft({...newPeriodDraft(start),priority:periodLabels.reduce((max,item)=>Math.max(max,item.priority),-1)+1}); setPeriodPreview({kind:'create',start,end:start}); setPeriodError(''); setPeriodFormOpen(true);
  };
  const editPeriod = (item: PeriodLabel) => {
    setSelectedPeriodId(item.id);
    setPeriodEditingId(item.id); setPeriodDraft({...item}); setPeriodPreview({kind:'create',start:item.start_date,end:item.end_date}); setPeriodError(''); setPeriodFormOpen(true);
  };
  const savePeriod = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!periodDraft.title.trim()||!periodDraft.category.trim()||!periodDraft.start_date||!periodDraft.end_date) return;
    if (periodDraft.end_date<periodDraft.start_date) { setPeriodError('La fecha final debe ser igual o posterior a la inicial.'); return; }
    const updated_at=new Date().toISOString();
    const savedId=periodEditingId??crypto.randomUUID();
    setSelectedPeriodId(savedId);
    if (periodEditingId) setPeriodLabels(prev=>prev.map(item=>item.id===periodEditingId?{...periodDraft,id:periodEditingId,title:periodDraft.title.trim(),updated_at}:item));
    else setPeriodLabels(prev=>[...prev,{...periodDraft,id:savedId,title:periodDraft.title.trim(),created_at:updated_at,updated_at}]);
    setPeriodPreview(null); setPeriodFormOpen(false); setPeriodEditingId(null); setPeriodError('');
  };
  const deletePeriod = (id: string) => {setPeriodLabels(prev=>prev.filter(item=>item.id!==id));if(selectedPeriodId===id)setSelectedPeriodId(null);if(periodEditingId===id){setPeriodFormOpen(false);setPeriodEditingId(null);setPeriodPreview(null);}};
  const closePeriodDialog = () => {
    setPeriodDialogOpen(false); setPeriodFormOpen(false); setPeriodEditingId(null); setPeriodPreview(null);
  };
  const cancelPeriodForm = () => {
    setPeriodFormOpen(false); setPeriodEditingId(null); setPeriodError('');
    setPeriodPreview(null);
  };
  useEffect(() => {
    const onKeyDown=(event:KeyboardEvent) => {
      if (event.key!=='Escape') return;
      if (gestureRef.current||periodDrawModeRef.current) { cancelPeriodDrawing(); return; }
      if (contextMenu) { setContextMenu(null); return; }
      if (colorDialogOpen) { setColorDialogOpen(false); return; }
      if (modalOpen) { closeModal(); return; }
      if (periodDialogOpen) closePeriodDialog();
    };
    document.addEventListener('keydown',onKeyDown);
    return () => document.removeEventListener('keydown',onKeyDown);
  },[periodDialogOpen,periodPreview,contextMenu,colorDialogOpen,modalOpen]);
  useEffect(()=>{
    const onKeyDown=(event:KeyboardEvent)=>{
      if (!(event.ctrlKey||event.metaKey)) return;
      const key=event.key.toLowerCase();
      if (key!=='z'&&key!=='y') return;
      if (document.activeElement instanceof HTMLElement&&document.activeElement.closest('input,textarea,select,[contenteditable="true"]')) return;
      event.preventDefault();
      if (key==='y'||event.shiftKey) redo(); else undo();
    };
    document.addEventListener('keydown',onKeyDown);
    return ()=>document.removeEventListener('keydown',onKeyDown);
  },[undo,redo]);
  const relativeScale = transform.scale/fitScale;
  const dailyZoomThreshold=Math.min(6.5,18/fitScale);
  const daily = focused&&relativeScale>=dailyZoomThreshold?focused:null;
  const dailyEvents = daily?(eventsByDate.get(daily.key)??[]).slice().sort((a,b)=>a.startTime.localeCompare(b.startTime)):[];
  const dailyTasks = daily?tasks.filter(item=>item.date===daily.key):[];
  const dailyHolidays = daily&&holidaysEnabled?(holidaysByDate.get(daily.key)??[]):[];
  const dailyPeriods = daily?periodLabels.filter(item=>item.start_date<=daily.key&&item.end_date>=daily.key).slice().sort((a,b)=>b.priority-a.priority||a.title.localeCompare(b.title)):[];
  useEffect(()=>setTaskTitle(''),[daily?.key]);
  const cellScreenWidth = CELL_W*transform.scale;
  const fontDay = relativeScale<1.6?Math.max(3,Math.min(8,cellScreenWidth*.22)):Math.min(16,Math.max(9,cellScreenWidth*.3));
  const showIntermediateDetails = relativeScale>=1.6&&relativeScale<dailyZoomThreshold&&cellScreenWidth>=44;
  const screenRatio = Math.max(1,Math.min(2,relativeScale/dailyZoomThreshold));
  const dailyBox = daily ? { left:transform.x+(GRID_X+CELL_W*(daily.day-1))*transform.scale, top:transform.y+(GRID_Y+ROW_H*daily.month)*transform.scale, width:CELL_W*transform.scale, height:ROW_H*transform.scale } : null;
  const uiFont = Math.min(17,11*screenRatio);
  const headingFont = Math.min(44,36*screenRatio);
  const rule = Math.min(1,1/transform.scale);
  const yearDisplayStyle = { left:transform.x+1450*transform.scale, top:transform.y+43*transform.scale, width:Math.max(52,Math.min(110,85*transform.scale)), height:Math.max(22,Math.min(46,46*transform.scale)), fontSize:Math.max(12,Math.min(38,38*transform.scale)) } as React.CSSProperties;
  const periodButtonStyle = { left:transform.x+1300*transform.scale, top:transform.y+59*transform.scale } as React.CSSProperties;
  const colorButtonStyle = focused ? { left:transform.x+(GRID_X+focused.day*CELL_W)*transform.scale-18, top:transform.y+(GRID_Y+focused.month*ROW_H)*transform.scale+2 } as React.CSSProperties : undefined;
  const colorDialogTitle = rangeSelection ? `${rangeSelection.start} — ${rangeSelection.end} (${selectedKeys.length} días)` : focused?.key??'';
  const undoStyle={left:transform.x+930*transform.scale,top:transform.y+59*transform.scale} as React.CSSProperties;
  const redoStyle={left:transform.x+962*transform.scale,top:transform.y+59*transform.scale} as React.CSSProperties;
  const annualStyle={left:transform.x+1040*transform.scale,top:transform.y+59*transform.scale,fontSize:Math.max(8,Math.min(11,9*transform.scale))} as React.CSSProperties;
  const holidayButtonStyle={left:transform.x+1170*transform.scale,top:transform.y+115*transform.scale,fontSize:Math.max(7,Math.min(10,9*transform.scale))} as React.CSSProperties;
  const holidayButtonTitle=holidayLoading?'Consultando La Nación…':holidayError||`Mostrar u ocultar feriados nacionales${holidayResponse?.updated_at?` · datos actualizados ${new Date(holidayResponse.updated_at).toLocaleString('es-AR')}`:''}`;
  const annualCenterX=viewportSizeRef.current?(viewportSizeRef.current.width-SHEET_W*fitScale)/2:transform.x;
  const annualCenterY=viewportSizeRef.current?(viewportSizeRef.current.height-SHEET_H*fitScale)/2:transform.y;
  const showAnnualReturn=relativeScale>1.05||Math.abs(transform.x-annualCenterX)>2||Math.abs(transform.y-annualCenterY)>2;
  const addTask=(event:React.FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if (!daily||!taskTitle.trim()) return;
    setTasks(prev=>[...prev,{id:crypto.randomUUID(),date:daily.key,title:taskTitle.trim(),completed:false}]);
    setTaskTitle('');
  };

  return <main className={`paper-viewport${periodDrawMode?' is-period-drawing':''}`} ref={viewportRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onClickCapture={onClickCapture} onContextMenu={onContextMenu}>
    <svg className="paper-vector" aria-label={`SOS TU PROYECTO MÁS IMPORTANTE ${year}`} viewBox={`0 0 ${SHEET_W} ${SHEET_H}`} width={SHEET_W*transform.scale} height={SHEET_H*transform.scale} style={{left:transform.x,top:transform.y}} xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width={SHEET_W} height={SHEET_H} fill="#fff" stroke="#e8e8e8" vectorEffect="non-scaling-stroke"/>
      <text x={GRID_X} y="78" fontFamily="Inter, Arial, sans-serif" fontWeight="600" fontSize="41" letterSpacing="-1.8" fill="#171717">SOS TU PROYECTO MÁS IMPORTANTE</text>
      <line x1={GRID_X} y1="109" x2={GRID_X+GRID_W} y2="109" stroke="#444" strokeWidth="1" vectorEffect="non-scaling-stroke"/>
      {days.map((monthDays,month)=><g key={`month-${month}`}>
        <text x={GRID_X-16} y={GRID_Y+month*ROW_H+31} textAnchor="end" fontFamily="Inter, Arial, sans-serif" fontWeight="500" fontSize="23" fill="#171717">{String(month+1).padStart(2,'0')}</text>
        <text x={GRID_X-16} y={GRID_Y+month*ROW_H+43} textAnchor="end" fontFamily="Inter, Arial, sans-serif" fontSize="7" letterSpacing=".2" fill="#696969">{MONTHS[month].toUpperCase()}</text>
        {monthDays.map(cell=>{
          if(!cell.valid)return <g key={`${month}-${cell.day}`}/>;
          const x=GRID_X+(cell.day-1)*CELL_W,y=GRID_Y+month*ROW_H;
          const associated=periodsByDate.get(cell.key)??[];
          const dayHolidayItems=holidaysEnabled?(holidaysByDate.get(cell.key)??[]):[];
          const resolvedFill=resolvedCalendarCellFill(cell.key,periodsByDate,dayColors,dayHolidayItems,holidaysEnabled);
          const hasFill=resolvedFill!==null;
          const grayMarker=hasGrayDayMarker(dayColors,cell.key);
          const marker=Math.min(5/transform.scale,CELL_W*.18,ROW_H*.12);
          const badgeRadius=Math.min(5/transform.scale,CELL_W*.18,ROW_H*.12);
          return <g key={`${month}-${cell.day}`}>
            {hasFill&&<rect x={x} y={y} width={CELL_W} height={ROW_H} fill={resolvedFill??'#fff'}/>}
            {selectedKeySet.has(cell.key)&&!periodDrawMode&&<rect x={x} y={y} width={CELL_W} height={ROW_H} fill="#a9c4db" opacity=".32"/>}
            {grayMarker&&<path d={`M ${x+.5} ${y+.5} h ${marker} v ${marker} Z`} fill="#737373" stroke="#fff" strokeWidth={Math.min(.7,.5/transform.scale)} vectorEffect="non-scaling-stroke" pointerEvents="none"><title>Fin de semana o día gris</title></path>}
            {associated.length>1&&<g pointerEvents="none" aria-label={`${associated.length} períodos asociados`}>
              <circle cx={x+CELL_W-5/transform.scale} cy={y+5/transform.scale} r={badgeRadius} fill="#fff" fillOpacity=".86" stroke="#555" strokeWidth=".7" vectorEffect="non-scaling-stroke"/>
              {cellScreenWidth>=24&&<text x={x+CELL_W-5/transform.scale} y={y+7/transform.scale} textAnchor="middle" fontFamily="Inter, Arial, sans-serif" fontSize={Math.min(6,Math.max(4,cellScreenWidth*.12))/transform.scale} fill="#222">{associated.length>9?'•':associated.length}</text>}
              <title>{associated.map(item=>`${item.title} (prioridad ${item.priority})`).join(' · ')}</title>
            </g>}
          </g>;
        })}
      </g>)}
      {days.map((monthDays,month)=><g key={`month-content-${month}`}>
        {monthDays.filter(cell=>cell.valid).map(cell=><g key={`content-${cell.day}`}>
          <text x={GRID_X+(cell.day-.5)*CELL_W} y={GRID_Y+month*ROW_H+Math.min(13,ROW_H*.2)} textAnchor="middle" fontFamily="Inter, Arial, sans-serif" fontWeight="500" fontSize={fontDay/transform.scale} fill="#777">{cell.day}</text>
          {showIntermediateDetails&&eventsByDate.has(cell.key)&&<g>
            <defs><clipPath id={`event-clip-${month}-${cell.day}`}><rect x={GRID_X+(cell.day-1)*CELL_W+2} y={GRID_Y+month*ROW_H+17} width={Math.max(0,CELL_W-4)} height={16}/></clipPath></defs>
            <text clipPath={`url(#event-clip-${month}-${cell.day})`} x={GRID_X+(cell.day-1)*CELL_W+3} y={GRID_Y+month*ROW_H+29} fontFamily="Inter, Arial, sans-serif" fontSize={Math.min(12,Math.max(8,cellScreenWidth*.22))/transform.scale} fill="#444">{`${eventsByDate.get(cell.key)?.[0].title??''} · ${eventsByDate.get(cell.key)?.[0].startTime??''}`}</text>
          </g>}
          {eventsByDate.has(cell.key)&&<g aria-label={`${eventsByDate.get(cell.key)!.length} eventos`} pointerEvents="none">
            {(eventsByDate.get(cell.key)??[]).slice(0,3).map((item,index,shown)=>{
              const radius=Math.min(2.2,Math.max(.35,(Math.min(cellScreenWidth,ROW_H*transform.scale)-1)/(shown.length*2)));
              const offset=(index-(shown.length-1)/2)*radius*2/transform.scale;
              const bottomInset=Math.max(radius+.5,Math.min(5*transform.scale,ROW_H*transform.scale/2));
              return <circle key={item.id} cx={GRID_X+(cell.day-.5)*CELL_W+offset} cy={GRID_Y+month*ROW_H+ROW_H-bottomInset/transform.scale} r={radius/transform.scale} fill={item.color}/>;
            })}
          </g>}
        </g>)}
      </g>)}
      <path d={`M ${GRID_X} ${GRID_Y} H ${GRID_X+GRID_W} M ${GRID_X} ${GRID_Y} V ${GRID_Y+12*ROW_H}`} fill="none" stroke="#777" strokeWidth="1" vectorEffect="non-scaling-stroke" shapeRendering="crispEdges"/>
      {Array.from({length:31},(_,index)=><line key={`v-${index}`} x1={GRID_X+(index+1)*CELL_W} y1={GRID_Y} x2={GRID_X+(index+1)*CELL_W} y2={GRID_Y+12*ROW_H} stroke="#888" strokeWidth="1" vectorEffect="non-scaling-stroke" shapeRendering="crispEdges"/>)}
      {Array.from({length:12},(_,index)=><line key={`h-${index}`} x1={GRID_X} y1={GRID_Y+(index+1)*ROW_H} x2={GRID_X+GRID_W} y2={GRID_Y+(index+1)*ROW_H} stroke="#888" strokeWidth="1" vectorEffect="non-scaling-stroke" shapeRendering="crispEdges"/>)}
      {focused&&<rect x={GRID_X+(focused.day-1)*CELL_W} y={GRID_Y+focused.month*ROW_H} width={CELL_W} height={ROW_H} fill="none" stroke="#202020" strokeWidth="1.5" vectorEffect="non-scaling-stroke" pointerEvents="none"/>}
      {selectedPeriodId&&days.flatMap((monthDays,month)=>monthDays.filter(cell=>cell.valid&&(periodsByDate.get(cell.key)??[]).some(item=>item.id===selectedPeriodId)).map(cell=><rect key={`selected-period-${selectedPeriodId}-${cell.key}`} x={GRID_X+(cell.day-1)*CELL_W} y={GRID_Y+month*ROW_H} width={CELL_W} height={ROW_H} fill="none" stroke="#263746" strokeOpacity=".8" strokeWidth="1.25" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" pointerEvents="none"/>))}
      {periodTitleSegments.map(segment=>{
        const x=GRID_X+(segment.startDay-1)*CELL_W;
        const y=GRID_Y+segment.month*ROW_H;
        const width=(segment.endDay-segment.startDay+1)*CELL_W;
        const availableWidth=width*transform.scale-20;
        const rowFontLimit=ROW_H*transform.scale*.4;
        if(rowFontLimit<11)return null;
        const desiredFont=Math.min(44,13+relativeScale*3.7,rowFontLimit);
        const fit=fitPeriodTitle(segment.title,availableWidth,desiredFont,11);
        if(!fit)return null;
        const clipId=`period-title-${segment.periodId.replace(/[^a-zA-Z0-9_-]/g,'')}-${segment.month}`;
        return <g key={`${segment.periodId}-${segment.month}`} pointerEvents="none">
          <defs><clipPath id={clipId}><rect x={x} y={y} width={width} height={ROW_H}/></clipPath></defs>
          <text clipPath={`url(#${clipId})`} x={x+width/2} y={y+ROW_H/2} textAnchor="middle" dominantBaseline="central" fontFamily="Inter, Arial, sans-serif" fontWeight="600" fontSize={fit.fontSize/transform.scale} fill="#26313a" stroke="#fff" strokeOpacity=".82" strokeWidth=".8" paintOrder="stroke" vectorEffect="non-scaling-stroke">{fit.text}<title>{segment.title}</title></text>
        </g>;
      })}
      {holidaysEnabled&&days.flatMap((monthDays,month)=>monthDays.filter(cell=>cell.valid&&(holidaysByDate.get(cell.key)?.length??0)>0).map(cell=>{
        const x=GRID_X+(cell.day-1)*CELL_W,y=GRID_Y+month*ROW_H;
        const holidayItems=holidaysByDate.get(cell.key)??[];
        const annotation=fitHolidayAnnotation(holidayItems,cellScreenWidth-7,relativeScale);
        if(!annotation)return null;
        const clipId=`holiday-label-${year}-${month}-${cell.day}`;
        return <g key={`holiday-label-${cell.key}`} pointerEvents="none" aria-hidden="true">
          <defs><clipPath id={clipId}><rect x={x} y={y} width={CELL_W} height={ROW_H}/></clipPath></defs>
          <text className="holiday-cell-annotation" clipPath={`url(#${clipId})`} x={x+3/transform.scale} y={y+ROW_H-10/transform.scale} textAnchor="start" fontFamily="Inter, Arial, sans-serif" fontWeight="600" fontSize={annotation.fontSize/transform.scale} fill={annotation.color} stroke="#fff" strokeOpacity=".88" strokeWidth={Math.min(1,.8/transform.scale)} paintOrder="stroke" vectorEffect="non-scaling-stroke">{annotation.text}<title>{annotation.title}</title></text>
        </g>;
      }))}
      {days.map((monthDays,month)=>monthDays.filter(cell=>cell.valid).map(cell=>{
        const x=GRID_X+(cell.day-1)*CELL_W, y=GRID_Y+month*ROW_H;
        const associated=periodsByDate.get(cell.key)??[];
        const dayHolidayItems=holidaysEnabled?(holidaysByDate.get(cell.key)??[]):[];
        const hoverName=dayHolidayItems.map(item=>item.name).join(' · ');
        const accessibleDetails=dayHolidayItems.length?hoverName:associated.length?`Períodos: ${associated.map(item=>item.title).join(', ')}`:'';
        const hoverTitle=dayHolidayItems.length?hoverName:associated.map(item=>`${item.title} · ${item.category} · prioridad ${item.priority}`).join('\n')||'Sin períodos ni marcas de feriado';
        return <rect key={`hit-${month}-${cell.day}`} x={x} y={y} width={CELL_W} height={ROW_H} fill="transparent" role="button" tabIndex={0} aria-label={`${cell.day} de ${MONTHS[month]} ${year}${accessibleDetails?`. ${accessibleDetails}`:''}. Doble clic para ver el día; Enter para crear un evento.`} onClick={event=>{selectCell(cell,event.shiftKey);const selected=associated.find(item=>item.id!==PERIOD_PREVIEW_ID);setSelectedPeriodId(selected?.id??null);}} onDoubleClick={()=>openDailyView(cell)} onKeyDown={event=>onCellKeyDown(event,cell)}><title>{hoverTitle}</title></rect>;
      }))}
      {focused&&!daily&&!periodDrawMode&&cellScreenWidth>=23&&<g className="selected-add" role="button" tabIndex={0} aria-label={`Crear evento para el ${focused.day} de ${MONTHS[focused.month]}`} onClick={openFocusedCreate} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();openFocusedCreate();}}}>
        <circle cx={GRID_X+focused.day*CELL_W-8/transform.scale} cy={GRID_Y+focused.month*ROW_H+17/transform.scale} r={7/transform.scale} fill="#fff" stroke="#333" vectorEffect="non-scaling-stroke"/>
        <path d={`M ${GRID_X+focused.day*CELL_W-11/transform.scale} ${GRID_Y+focused.month*ROW_H+17/transform.scale} h ${6/transform.scale} m ${-3/transform.scale} ${-3/transform.scale} v ${6/transform.scale}`} stroke="#222" strokeWidth="1" vectorEffect="non-scaling-stroke" pointerEvents="none"/>
      </g>}
    </svg>
    {periodDrawMode&&<div className="period-draw-hint" style={{left:transform.x+GRID_X*transform.scale,top:transform.y+(GRID_Y-28)*transform.scale,fontSize:Math.max(9,Math.min(12,10*transform.scale))}} aria-live="polite">Arrastrá entre fechas · borde superior/inferior cambia el año · Esc cancela</div>}
    <span className="year-display" style={yearDisplayStyle} aria-label={`Año ${year}`}>{year}</span>
    <button type="button" className="history-trigger" data-no-zoom style={undoStyle} disabled={!canUndo} aria-label="Deshacer" title="Deshacer (Ctrl/Cmd+Z)" onClick={undo}>↶</button>
    <button type="button" className="history-trigger" data-no-zoom style={redoStyle} disabled={!canRedo} aria-label="Rehacer" title="Rehacer (Ctrl/Cmd+Shift+Z)" onClick={redo}>↷</button>
    {showAnnualReturn&&<button type="button" className="annual-trigger" data-no-zoom style={annualStyle} aria-label="Volver a la vista anual" onClick={returnAnnualView}>VOLVER A VISTA ANUAL</button>}
    <button type="button" className="period-trigger" data-no-zoom style={{...periodButtonStyle,fontSize:Math.max(8,Math.min(11,9*transform.scale))}} onClick={()=>openPeriodManager()}>+ PERÍODO</button>
    <button type="button" className={`holiday-trigger${holidaysEnabled?' is-active':''}`} data-no-zoom style={holidayButtonStyle} aria-pressed={holidaysEnabled} title={holidayButtonTitle} onClick={()=>setHolidaysEnabled(value=>!value)}><i aria-hidden="true"/>{holidayLoading?'Consultando…':'Mostrar feriados'}</button>
    {contextMenu&&<div className="paper-context-menu" data-no-zoom style={{left:contextMenu.x,top:contextMenu.y}} role="menu" aria-label={`Acciones para ${contextMenu.cell.key}`}>
      <strong>{contextMenu.cell.key}</strong>
      <button type="button" role="menuitem" onClick={()=>{openDailyView(contextMenu.cell);setContextMenu(null);}}>Ver día</button>
      <button type="button" role="menuitem" onClick={()=>{openCreate(contextMenu.cell);setContextMenu(null);}}>Crear evento</button>
      <button type="button" role="menuitem" onClick={()=>{setFocused(contextMenu.cell);setColorDraft(dayColors[contextMenu.cell.key]??palette[0]??defaultPalette[0]);setColorDialogOpen(true);setContextMenu(null);}}>Colorear fecha</button>
      <button type="button" role="menuitem" onClick={()=>{setFocused(contextMenu.cell);setPeriodDraft({...newPeriodDraft(contextMenu.cell.key),priority:periodLabels.reduce((max,item)=>Math.max(max,item.priority),-1)+1});setPeriodEditingId(null);setPeriodError('');setPeriodPreview({kind:'create',start:contextMenu.cell.key,end:contextMenu.cell.key});setPeriodFormOpen(true);setPeriodDialogOpen(true);setPeriodFilterDate(null);setContextMenu(null);}}>Crear período</button>
      {(periodsByDate.get(contextMenu.cell.key)?.length??0)>0&&<button type="button" role="menuitem" onClick={()=>{openPeriodManager(contextMenu.cell.key);setContextMenu(null);}}>Ver períodos asociados ({periodsByDate.get(contextMenu.cell.key)!.length})</button>}
    </div>}
    {focused&&!daily&&cellScreenWidth>=23&&<button type="button" className="day-color-trigger" data-no-zoom style={colorButtonStyle} aria-label={rangeSelection?`Colorear ${selectedKeys.length} días`:`Colorear ${focused.key}`} title="Colorear fecha o rango" onClick={openColorDialog}><i style={{background:dayColors[focused.key]??'#fff'}}/></button>}
    {colorDialogOpen&&<div className="feature-backdrop" data-no-zoom onPointerDown={event=>event.stopPropagation()} onClick={event=>{if(event.target===event.currentTarget)setColorDialogOpen(false);}}>
      <section className="feature-modal color-modal" role="dialog" aria-modal="true" aria-labelledby="color-modal-title">
        <header className="feature-heading"><div><span>COLOR DE CELDA</span><h2 id="color-modal-title">{rangeSelection?`${selectedKeys.length} días seleccionados`:'Colorear fecha'}</h2><small>{colorDialogTitle}</small></div><button type="button" className="feature-close" aria-label="Cerrar selector de color" onClick={()=>setColorDialogOpen(false)}>×</button></header>
        <p className="range-help">Seleccioná una fecha; con Shift + clic podés extender el rango.</p>
        <div className="personal-palette">{palette.map(value=><button type="button" key={value} aria-label={`Seleccionar color ${value}`} aria-pressed={colorDraft===value} className={colorDraft===value?'palette-chip active':''} style={{background:value}} onClick={()=>setColorDraft(value)}/>)}</div>
        <label className="custom-color">Personalizar paleta<input aria-label="Personalizar color de la paleta" type="color" value={colorDraft} onChange={event=>customizeColor(event.target.value)}/></label>
        <footer className="feature-actions"><button type="button" onClick={()=>setColorDialogOpen(false)}>Cancelar</button>{selectedKeys.some(key=>dayColors[key])&&<button type="button" onClick={clearDayColor}>Quitar color</button>}<button type="button" className="feature-primary" onClick={applyDayColor}>Aplicar</button></footer>
      </section>
    </div>}
    {periodDialogOpen&&<div className="feature-backdrop" data-no-zoom onPointerDown={event=>event.stopPropagation()} onClick={event=>{if(event.target===event.currentTarget)closePeriodDialog();}}>
      <section className="feature-modal period-modal" role="dialog" aria-modal="true" aria-labelledby="period-modal-title">
        <header className="feature-heading"><div><span>CALENDARIO ANUAL</span><h2 id="period-modal-title">Períodos</h2></div><button type="button" className="feature-close" aria-label="Cerrar períodos" onClick={closePeriodDialog}>×</button></header>
        <div className="period-create-actions"><button type="button" className="new-period-button" onClick={()=>startPeriodDrawing()}>+ Período: dibujar en la hoja</button><button type="button" className="new-period-secondary" onClick={newPeriod}>Ingresar fechas</button></div>
        {periodFilterDate&&<p className="period-filter-note">Períodos del {periodFilterDate} <button type="button" onClick={()=>setPeriodFilterDate(null)}>Mostrar todos</button></p>}
        <div className="period-list">{(periodFilterDate?periodLabels.filter(item=>item.start_date<=periodFilterDate&&item.end_date>=periodFilterDate):periodLabels).length===0?<p className="empty-periods">{periodFilterDate?'No hay períodos en esta fecha.':'Todavía no hay períodos.'}</p>:(periodFilterDate?periodLabels.filter(item=>item.start_date<=periodFilterDate&&item.end_date>=periodFilterDate):periodLabels).slice().sort((a,b)=>a.start_date.localeCompare(b.start_date)||b.priority-a.priority).map(item=><article className="period-item" key={item.id}>
          <i style={{background:item.color}}/><div><strong>{item.title}</strong><small>{item.category} · {item.start_date} — {item.end_date} · prioridad {item.priority}</small></div><button type="button" onClick={()=>editPeriod(item)}>Editar</button><button type="button" onClick={()=>deletePeriod(item.id)}>Eliminar</button>
        </article>)}</div>
        {periodFormOpen&&<form className="period-form" onSubmit={savePeriod}>
          <h3>{periodEditingId?'Editar período':'Nuevo período'}</h3>
          <label>Nombre<input autoFocus required maxLength={50} value={periodDraft.title} onChange={event=>setPeriodDraft({...periodDraft,title:event.target.value})} placeholder="Ej. Vacaciones"/></label>
          <label>Categoría<select value={periodDraft.category} onChange={event=>setPeriodDraft({...periodDraft,category:event.target.value})}><option>Vacaciones</option><option>Proyectos</option><option>Exámenes</option><option>Trabajo</option><option>Personal</option><option>Otro</option></select></label>
          <div className="form-pair"><label>Desde<input required type="date" value={periodDraft.start_date} onChange={event=>setPeriodDraft({...periodDraft,start_date:event.target.value})}/></label><label>Hasta<input required type="date" value={periodDraft.end_date} onChange={event=>setPeriodDraft({...periodDraft,end_date:event.target.value})}/></label></div>
          {periodEditingId&&<button type="button" className="range-redraw" onClick={()=>startPeriodDrawing(periodEditingId)}>Ajustar intervalo arrastrando en la hoja</button>}
          <div className="period-colors"><span>Color</span><div className="personal-palette">{palette.map(value=><button type="button" key={value} aria-label={`Seleccionar ${value}`} aria-pressed={periodDraft.color===value} className={periodDraft.color===value?'palette-chip active':''} style={{background:value}} onClick={()=>setPeriodDraft({...periodDraft,color:value})}/>)}</div><input aria-label="Personalizar color de etiqueta" type="color" value={periodDraft.color} onChange={event=>{customizeColor(event.target.value);setPeriodDraft({...periodDraft,color:event.target.value});}}/></div>
          <label className="priority-field">Prioridad (más alta se muestra)<input type="number" step="1" value={periodDraft.priority} onChange={event=>setPeriodDraft({...periodDraft,priority:Number(event.target.value)})}/></label>
          <label>Descripción<textarea rows={2} maxLength={300} value={periodDraft.description} onChange={event=>setPeriodDraft({...periodDraft,description:event.target.value})} placeholder="Opcional"/></label>
          {periodError&&<p className="form-error" role="alert">{periodError}</p>}
          <footer className="feature-actions"><button type="button" onClick={cancelPeriodForm}>Cancelar</button>{periodEditingId&&<button type="button" onClick={()=>deletePeriod(periodEditingId)}>Eliminar</button>}<button type="submit" className="feature-primary">{periodEditingId?'Guardar cambios':'Guardar período'}</button></footer>
        </form>}
      </section>
    </div>}
    {daily&&dailyBox&&<section className="daily-paper" style={{left:dailyBox.left,top:dailyBox.top,width:dailyBox.width,height:dailyBox.height,'--detail-font':`${uiFont}px`,'--detail-label':`${Math.max(9,uiFont-2)}px`,'--detail-date':`${headingFont}px`,'--detail-rule':`${rule}px`,'--detail-pad':`${Math.max(10,Math.min(17,uiFont+3))}px`,'--detail-gap':`${Math.max(6,uiFont-2)}px`} as React.CSSProperties} onPointerDown={event=>{if((event.target as HTMLElement).closest('input,textarea,select,button'))event.stopPropagation();}} onClick={event=>event.stopPropagation()}>
      <header className="daily-heading"><div><span>{MONTHS[daily.month].toUpperCase()} {year}</span><strong>{String(daily.day).padStart(2,'0')}</strong></div><div className="daily-tools"><span className="daily-count">{dailyEvents.length} {dailyEvents.length===1?'EVENTO':'EVENTOS'}</span><button type="button" className="daily-color-action" onClick={openColorDialog}>Color</button></div></header>
      {dailyHolidays.length>0&&<section className="daily-holiday-list" aria-label="Nombre del feriado">{dailyHolidays.map(item=><article key={item.id}><strong>{item.name}</strong></article>)}</section>}
      {dailyPeriods.length>0&&<div className="daily-period-list" aria-label="Períodos que incluyen este día">{dailyPeriods.map(item=><button type="button" key={item.id} title={`${item.category} · prioridad ${item.priority}${item.description?` · ${item.description}`:''}`} onClick={()=>{openPeriodManager(daily.key);editPeriod(item);}}><i style={{background:item.color}}/>{item.title}</button>)}</div>}
      {dailyEvents.length===0&&dailyTasks.length===0&&<p className="daily-empty">Este día todavía no tiene anotaciones.</p>}
      <div className="daily-events" data-scrollable>
        {dailyEvents.map(item=><article className="daily-event" key={item.id}>
          <div className="event-topline"><span className="event-title"><i style={{background:item.color}}/>{item.title}</span><span className="event-actions"><button type="button" onClick={()=>openEdit(item)}>Editar</button><button type="button" onClick={()=>deleteEvent(item.id)}>Eliminar</button></span></div>
          <div className="event-meta"><time>{item.startTime}–{item.endTime}</time><span>{item.category}</span></div>
          {item.description&&<p className="event-description">{item.description}</p>}
        </article>)}
      </div>
      <section className="daily-task-section" data-scrollable>
        <div className="daily-task-heading"><span>TAREAS</span><small>{dailyTasks.filter(item=>item.completed).length}/{dailyTasks.length}</small></div>
        {dailyTasks.map(item=><div className={`daily-task${item.completed?' is-complete':''}`} key={item.id}>
          <label><input type="checkbox" checked={item.completed} onChange={event=>setTasks(prev=>prev.map(task=>task.id===item.id?{...task,completed:event.target.checked}:task))}/><span>{item.title}</span></label>
          <button type="button" aria-label={`Eliminar tarea ${item.title}`} onClick={()=>setTasks(prev=>prev.filter(task=>task.id!==item.id))}>×</button>
        </div>)}
        <form className="daily-task-add" data-no-zoom onSubmit={addTask}><input aria-label="Nueva tarea" value={taskTitle} onChange={event=>setTaskTitle(event.target.value)} placeholder="Añadir tarea"/><button type="submit" aria-label="Guardar tarea">+</button></form>
      </section>
      <button type="button" className="add-line" onClick={()=>openCreate(daily)}>+ Añadir evento</button>
    </section>}
    {modalOpen&&<div className="modal-backdrop" data-no-zoom onPointerDown={event=>event.stopPropagation()} onClick={event=>{if(event.target===event.currentTarget)closeModal();}}>
      <form className="event-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" onSubmit={saveEvent}>
        <div className="modal-heading"><div><span>{editingId?'EDITAR ANOTACIÓN':'NUEVA ANOTACIÓN'}</span><h2 id="modal-title">{editingId?'Editar evento':'Añadir evento'}</h2></div><button type="button" className="close-modal" aria-label="Cerrar formulario" onClick={closeModal}>×</button></div>
        <label>Título<input autoFocus required maxLength={100} value={draft.title} onChange={event=>setDraft({...draft,title:event.target.value})} placeholder="Nombre del evento"/></label>
        <div className="form-pair"><label>Fecha<input required type="date" value={draft.date} onChange={event=>setDraft({...draft,date:event.target.value})}/></label><label>Categoría<select value={draft.category} onChange={event=>setDraft({...draft,category:event.target.value as EventCategory})}>{CATEGORIES.map(category=><option key={category}>{category}</option>)}</select></label></div>
        <div className="form-pair"><label>Inicio<input required type="time" value={draft.startTime} onChange={event=>setDraft({...draft,startTime:event.target.value})}/></label><label>Finalización<input required type="time" value={draft.endTime} onChange={event=>setDraft({...draft,endTime:event.target.value})}/></label></div>
        <label>Descripción<textarea rows={3} maxLength={500} value={draft.description} onChange={event=>setDraft({...draft,description:event.target.value})} placeholder="Detalles o notas"/></label>
        <fieldset className="color-field"><legend>Indicador</legend><div className="color-picker">{colors.map(value=><button type="button" key={value} aria-label={`Color ${value}`} aria-pressed={draft.color===value} className={draft.color===value?'chosen':''} style={{background:value}} onClick={()=>setDraft({...draft,color:value})}/>)}</div></fieldset>
        {formError&&<p className="form-error" role="alert">{formError}</p>}
        <div className="modal-actions"><button type="button" className="cancel-button" onClick={closeModal}>Cancelar</button><button type="submit" className="save-button">{editingId?'Guardar cambios':'Guardar evento'}</button></div>
      </form>
    </div>}
  </main>;
}

export default App;
