import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { invalidJsonMiddleware } from './invalid-json.middleware';

@Injectable()
export class JsonErrorMiddleware implements OnApplicationBootstrap {
  constructor(@Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost) {}

  onApplicationBootstrap(): void {
    this.adapterHost.httpAdapter.getInstance().use(invalidJsonMiddleware);
  }
}
