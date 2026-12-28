import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';

@Injectable()
export class LoggerMiddleware implements NestMiddleware {
  constructor(private readonly logger: Logger) {}

  use(req: Request, res: Response, next: NextFunction) {
    const { ip, method, originalUrl } = req;
    const [path, ...query] = originalUrl.split('?');
    const startedAt = performance.now();

    res.on('finish', () => {
      const { statusCode } = res;
      const contentLength = res.get('content-length');
      this.logger.log(`${method} ${path} ${statusCode}`, {
        'http.request.method': method,
        'url.path': path,
        'url.query': query.join('?') || undefined,
        'http.response.status_code': statusCode,
        'http.response.body.size': contentLength && Number(contentLength),
        'user_agent.original': req.get('user-agent'),
        'client.address': ip,
        durationMs: Math.round(performance.now() - startedAt),
      });
    });

    next();
  }
}
