import { Injectable } from '@nestjs/common';

export interface InboxItem {
  at: string;
  source: 'webhook' | 'mqtt';
  topic?: string;
  /** Mensagem como chegou (null quando passa do limite de tamanho). */
  payload: unknown;
  readings: number;
  warnings: string[];
}

const MAX_BYTES = 100_000;
const MAX_CONNECTIONS = 500;

/**
 * Última mensagem recebida por conexão, só em memória. Serve para mapear os campos a partir do que o
 * equipamento manda de verdade e para mostrar por que uma mensagem não virou leitura.
 */
@Injectable()
export class InboxService {
  private readonly items = new Map<string, InboxItem>();

  record(connectionId: string, item: Omit<InboxItem, 'at'>): void {
    let size = Infinity;
    try {
      size = JSON.stringify(item.payload)?.length ?? 0;
    } catch {
      /* sem representação em JSON */
    }
    this.items.delete(connectionId);
    this.items.set(connectionId, { at: new Date().toISOString(), ...item, payload: size <= MAX_BYTES ? item.payload : null });
    if (this.items.size > MAX_CONNECTIONS) this.items.delete(this.items.keys().next().value!);
  }

  /** Quem chama confere antes se a conexão é da empresa. */
  last(connectionId: string): InboxItem | null {
    return this.items.get(connectionId) ?? null;
  }
}
