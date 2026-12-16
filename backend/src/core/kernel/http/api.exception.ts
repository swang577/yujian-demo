import { HttpException } from '@nestjs/common';

export class ApiException extends HttpException {
  readonly code: string;
  readonly category?: string;

  constructor(status: number, code: string, category?: string) {
    super({ code, message: code, category }, status);
    this.code = code;
    this.category = category;
  }
}
