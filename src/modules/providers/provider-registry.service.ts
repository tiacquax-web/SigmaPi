import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PROVIDER_ADAPTERS, ProviderAdapter } from './provider-adapter.interface.js';

@Injectable()
export class ProviderRegistry {
  private readonly byCode: Map<string, ProviderAdapter>;

  constructor(@Inject(PROVIDER_ADAPTERS) adapters: ProviderAdapter[]) {
    this.byCode = new Map(adapters.map((a) => [a.code, a]));
  }

  get(code: string): ProviderAdapter {
    const adapter = this.byCode.get(code);
    if (!adapter) throw new NotFoundException(`Provedor desconhecido: ${code}`);
    return adapter;
  }

  has(code: string): boolean {
    return this.byCode.has(code);
  }

  list(): { code: string; name: string; pull: boolean; webhook: boolean; outbound: boolean }[] {
    return [...this.byCode.values()].map((a) => ({
      code: a.code,
      name: a.displayName,
      pull: a.capabilities.pull,
      webhook: a.capabilities.webhook,
      outbound: !!a.capabilities.outbound,
    }));
  }
}
