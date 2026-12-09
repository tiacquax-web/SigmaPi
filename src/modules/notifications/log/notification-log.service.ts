import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NotificationLog } from './notification-log.entity.js';

@Injectable()
export class NotificationLogService {
  constructor(@InjectRepository(NotificationLog) private readonly repo: Repository<NotificationLog>) {}

  record(entry: Omit<NotificationLog, 'id' | 'createdAt'>) {
    return this.repo.save(this.repo.create({ ...entry, subject: entry.subject.slice(0, 300), detail: entry.detail?.slice(0, 2000) ?? null }));
  }

  list(condominiumId?: string, limit = 200) {
    return this.repo.find({ where: condominiumId ? { condominiumId } : {}, order: { createdAt: 'DESC' }, take: Math.min(limit, 1000) });
  }
}
