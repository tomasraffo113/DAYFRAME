import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { createArgentinaHolidayService } from './argentina-holidays.mjs';
import { createHolidayHandler } from './vite-holidays-plugin.mjs';

const distDirectory=resolve(process.cwd(),'dist');
const service=createArgentinaHolidayService();
const holidayHandler=createHolidayHandler(service);
const contentTypes=new Map([
  ['.html','text/html; charset=utf-8'],['.js','text/javascript; charset=utf-8'],['.css','text/css; charset=utf-8'],
  ['.svg','image/svg+xml'],['.png','image/png'],['.jpg','image/jpeg'],['.jpeg','image/jpeg'],['.woff2','font/woff2'],
  ['.ico','image/x-icon'],['.json','application/json; charset=utf-8'],
]);

async function serveStatic(request,response) {
  if(request.method!=='GET'&&request.method!=='HEAD'){
    response.statusCode=405;
    response.setHeader('allow','GET, HEAD');
    response.end();
    return;
  }
  let pathname;
  try { pathname=decodeURIComponent(new URL(request.url??'/', 'http://localhost').pathname); }
  catch { response.statusCode=400;response.end('Bad request');return; }
  const requested=pathname==='/'?'index.html':pathname.replace(/^\/+/, '');
  let file=resolve(distDirectory,requested);
  if(file!==distDirectory&&!file.startsWith(`${distDirectory}${sep}`)){
    response.statusCode=403;
    response.end('Forbidden');
    return;
  }
  try {
    const info=await stat(file);
    if(info.isDirectory())file=resolve(file,'index.html');
  } catch { file=resolve(distDirectory,'index.html'); }
  try {
    const body=await readFile(file);
    response.statusCode=200;
    response.setHeader('content-type',contentTypes.get(extname(file).toLowerCase())??'application/octet-stream');
    response.setHeader('cache-control',file.endsWith('index.html')?'no-cache':'public, max-age=31536000, immutable');
    response.setHeader('x-content-type-options','nosniff');
    response.end(request.method==='HEAD'?undefined:body);
  } catch {
    response.statusCode=503;
    response.setHeader('content-type','text/plain; charset=utf-8');
    response.end('No se encontró la aplicación compilada. Ejecutá npm run build.');
  }
}

const server=createServer((request,response)=>holidayHandler(request,response,()=>serveStatic(request,response)));
const port=Number(process.env.PORT??5173);
const host=process.env.HOST??'127.0.0.1';
server.listen(port,host,()=>process.stdout.write(`DAYFRAME listo en http://${host}:${port}/\n`));
