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

  /** O provedor existe para quem está pedindo? Os da plataforma ficam escondidos das empresas clientes. */
  visible(code: string, platformAdmin: boolean): boolean {
    return platformAdmin || !this.byCode.get(code)?.platformOnly;
  }

  list(platformAdmin = false) {
    return [...this.byCode.values()]
      .filter((a) => this.visible(a.code, platformAdmin))
      .map((a) => ({
        code: a.code,
        name: a.displayName,
        pull: a.capabilities.pull,
        webhook: a.capabilities.webhook,
        outbound: !!a.capabilities.outbound,
        ...(a.panel ? { panel: a.panel } : {}),
      }));
  }
}
