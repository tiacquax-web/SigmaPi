import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AiReading, parseVisor } from './ai-compare.js';

const Visor = z.object({
  digits: z.string().nullable().describe('Dígitos do visor, com vírgula antes dos decimais. Nulo se não der para ler.'),
  confidence: z.enum(['high', 'medium', 'low']),
  reason: z.string().nullable().describe('Motivo em português, até 12 palavras, se não leu ou ficou em dúvida.'),
});

const SYSTEM = `Você lê o visor de medidores de água, gás e energia em fotos tiradas em condomínios.
Devolva só o consumo acumulado (totalizador) mostrado no visor.
- Rolos pretos, ou com fundo preto, são a parte inteira. Rolos vermelhos, ou depois da vírgula, são decimais.
- Mantenha os zeros à esquerda e escreva a vírgula antes dos decimais. Ponteiros pequenos não entram.
- Rolo parado entre dois números: use o menor, exceto entre 9 e 0, quando vale o 9.
- Número de série, vazão, data, classe e código de barras não são a leitura.
- Não adivinhe. Dígito coberto, borrado ou com reflexo: digits nulo e o motivo em reason.
- confidence é "high" só quando todos os dígitos da parte inteira estão nítidos, e "low" quando algum deles é incerto.`;

const UTILITY: Record<string, string> = { water: 'água', gas: 'gás', energy: 'energia' };

export interface AiResult extends AiReading {
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** Falha que não melhora tentando de novo com a mesma foto. */
export class AiPermanentError extends Error {}

/** Lê a foto com o Claude. Não recebe o valor digitado nem dados do morador ou do condomínio. */
@Injectable()
export class AiReaderService {
  private client: Anthropic | null = null;

  /** Sem chave no servidor, a leitura por IA não é oferecida a nenhuma empresa. */
  get available(): boolean {
    return !!process.env.ANTHROPIC_API_KEY;
  }

  async read(photo: { contentType: string; bytes: Buffer }, meter: { utility: string; unit: string }): Promise<AiResult> {
    this.client ??= new Anthropic({ timeout: 90_000, maxRetries: 2 });
    try {
      const res = await this.client.beta.messages.parse({
        model: process.env.FIELD_AI_MODEL || 'claude-opus-5-6',
        max_tokens: 4000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        output_config: { effort: 'low', format: betaZodOutputFormat(Visor) },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: photo.contentType as 'image/jpeg' | 'image/png' | 'image/webp', data: photo.bytes.toString('base64') } },
              { type: 'text', text: `Medidor de ${UTILITY[meter.utility] ?? meter.utility}, em ${meter.unit}. Qual é a leitura?` },
            ],
          },
        ],
      });
      if (res.stop_reason === 'refusal') throw new AiPermanentError('A IA não analisou esta foto');
      if (res.stop_reason !== 'end_turn' || !res.parsed_output) throw new Error(`Resposta incompleta da IA (${res.stop_reason})`);
      const out = res.parsed_output;
      const value = parseVisor(out.digits);
      return {
        value,
        confidence: value === null ? 'low' : out.confidence,
        reason: out.reason?.trim().slice(0, 200) || null,
        model: res.model,
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
      };
    } catch (err) {
      if (err instanceof Anthropic.BadRequestError) throw new AiPermanentError(err.message);
      throw err;
    }
  }
}
