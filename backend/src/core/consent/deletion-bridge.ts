import { Injectable } from '@nestjs/common';

@Injectable()
export class DeletionBridge {
  private scheduler: ((userId: string) => Promise<{ executeAt: string }>) | undefined;
  private reader: ((userId: string) => Promise<string | null>) | undefined;

  register(scheduler: (userId: string) => Promise<{ executeAt: string }>): void {
    this.scheduler = scheduler;
  }

  registerExisting(reader: (userId: string) => Promise<string | null>): void {
    this.reader = reader;
  }

  schedule(userId: string): Promise<{ executeAt: string }> {
    if (!this.scheduler) throw new Error('Account deletion is not available');
    return this.scheduler(userId);
  }

  async existing(userId: string): Promise<{ executeAt: string } | null> {
    if (!this.reader) throw new Error('Account deletion is not available');
    const executeAt = await this.reader(userId);
    return executeAt ? { executeAt } : null;
  }
}
