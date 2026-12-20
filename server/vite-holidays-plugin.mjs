import { createArgentinaHolidayService } from './argentina-holidays.mjs';

export function createHolidayHandler(service) {
  return async (request, response, next) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const match = url.pathname.match(/^\/api\/holidays\/(\d{4})\/?$/);
    if (!match) {
      if (url.pathname.startsWith('/api/holidays')) {
        response.statusCode = 404;
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.end(JSON.stringify({ error: 'Ruta de feriados no encontrada.' }));
        return;
      }
      next();
      return;
    }
    if (request.method !== 'GET') {
      response.statusCode = 405;
      response.setHeader('allow', 'GET');
      response.end();
      return;
    }
    try {
      const value = await service.getYear(Number(match[1]));
      response.statusCode = 200;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.setHeader('cache-control', 'no-store');
      response.end(JSON.stringify(value));
    } catch (error) {
      response.statusCode = 503;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.setHeader('cache-control', 'no-store');
      response.end(JSON.stringify({ error: error instanceof Error ? error.message : 'No se pudo cargar el calendario de feriados.' }));
    }
  };
}

export function argentinaHolidaysPlugin() {
  return {
    name: 'dayframe-argentina-holidays',
    configureServer(server) {
      server.middlewares.use(createHolidayHandler(createArgentinaHolidayService()));
    },
    configurePreviewServer(server) {
      server.middlewares.use(createHolidayHandler(createArgentinaHolidayService()));
    },
  };
}
