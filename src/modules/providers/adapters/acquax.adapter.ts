import { Injectable } from '@nestjs/common';
import { AcquaxClient, AcquaxError } from '../acquax/acquax-client.js';
import { ACQUAX_DEFAULT_BASE_URL } from '../acquax/acquax-mapper.js';
import {
  ConnectionTestReport,
  NormalizedDevice,
  NormalizedReading,
  ProviderAdapter,
  ProviderContext,
  WebhookParseResult,
} from '../provider-adapter.interface.js';

export interface AcquaxSettings {
  baseUrl?: string;
  reservoirs?: { enabled?: boolean };
  /**
   * Medidores: a API do AcquaX pede a leitura acumulada, então só vão os condomínios ligados aqui
   * (liga-se cada um quando as leituras estiverem ajustadas). 7h e 19h + alertas na hora.
   */
  meters?: { condominiumIds?: string[] };
  /** Até onde os medidores já foram enviados (received_at), gravado pelo próprio envio. */
  metersCursor?: string;
}

export function acquaxClient(ctx: ProviderContext, fetchFn?: typeof fetch): AcquaxClient {
  const s = ctx.settings as AcquaxSettings;
  return new AcquaxClient(ctx.credentials.apiKey ?? '', ctx.credentials.baseUrl || s.baseUrl || ACQUAX_DEFAULT_BASE_URL, fetchFn);
}

/**
 * AcquaX Control: integração de SAÍDA. O SigmaPi envia o nível dos reservatórios (a cada
 * 5 minutos) e, nos condomínios ligados, os medidores às 7h e 19h e os alertas na hora
 * (AcquaxExportService). Não coleta nada daqui.
 */
@Injectable()
export class AcquaxAdapter implements ProviderAdapter {
  readonly code = 'acquax';
  readonly displayName = 'AcquaX Control (envio)';
  readonly platformOnly = true;
  readonly panel = {
    title: 'AcquaX Control: envio dos dados',
    intro:
      'Aqui o SigmaPi envia, não coleta. Crie a chave no AcquaX em API (Gerenciador de API) com as permissões Reservatórios → Criação e Leituras → Criação e cole abaixo. O nível de cada reservatório vai em metros a cada 5 minutos, com temperatura, bateria e sinal quando o sensor informa. O reservatório é encontrado no AcquaX pelo nome, então os nomes precisam ser iguais nos dois sistemas.',
    keyLabel: 'Chave da API do AcquaX (ak_...)',
    baseUrl: ACQUAX_DEFAULT_BASE_URL,
    metersIntro:
      'O AcquaX recebe a leitura acumulada (totalizador) de cada hora, e os alertas vão na hora, junto com a última leitura. Ligue um condomínio só depois de conferir que as leituras dele batem com as dos moradores. O medidor é encontrado no AcquaX pelo número de série (GL Id ou Registro/Chassi). Medidores de energia não vão.',
  };
  readonly capabilities = { pull: false, webhook: false, outbound: true };
  readonly defaultSettings: AcquaxSettings = { reservoirs: { enabled: true }, meters: { condominiumIds: [] } };

  async testConnection(ctx: ProviderContext): Promise<ConnectionTestReport> {
    // Lote vazio: a API responde 400/422 se a chave foi aceita e 401/403 se não foi. Nada é gravado.
    try {
      await acquaxClient(ctx).post('/telemetry/reservoirs', { readings: [] });
    } catch (err) {
      if (!(err instanceof AcquaxError) || err.status !== 400) throw err;
    }
    return { checks: ['Chave aceita pelo AcquaX Control (teste sem gravar nada).'] };
  }

  async listDevices(): Promise<NormalizedDevice[]> {
    return [];
  }

  async fetchReadings(): Promise<NormalizedReading[]> {
    return [];
  }

  verifyWebhook(): boolean {
    return false;
  }

  parseWebhook(): WebhookParseResult {
    return { devices: [], readings: [] };
  }
}
