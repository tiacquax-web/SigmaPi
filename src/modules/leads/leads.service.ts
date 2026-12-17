import { HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MailerService } from '../notifications/mailer.service.js';
import { CreateLeadDto, UpdateLeadDto } from './dto/lead.dto.js';
import { Lead } from './lead.entity.js';

const PROFILE_LABEL: Record<string, string> = {
  empresa_medicao: 'Empresa de medição',
  condominio: 'Condomínio / síndico',
  administradora: 'Administradora',
  prestadora: 'Prestadora de serviços',
  construtora: 'Construtora / incorporadora',
  outro: 'Outro',
};
const MEASUREMENT_LABEL: Record<string, string> = {
  fotomedicao: 'Fotomedição',
  telemetria: 'Telemetria',
  iot: 'IoT / sensores',
  planilha: 'Planilhas',
  leitura_manual: 'Leitura manual',
};
const UTILITY_LABEL: Record<string, string> = { agua: 'Água', gas: 'Gás', energia: 'Energia', reservatorios: 'Reservatórios' };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

@Injectable()
export class LeadsService {
  private readonly logger = new Logger(LeadsService.name);
  /** Limite simples por IP: até 5 pedidos a cada 10 minutos. */
  private readonly hits = new Map<string, number[]>();

  constructor(
    @InjectRepository(Lead) private readonly repo: Repository<Lead>,
    private readonly mailer: MailerService,
    private readonly config: ConfigService,
  ) {}

  async create(dto: CreateLeadDto, ip: string | null): Promise<{ ok: true }> {
    // Robô preencheu o campo escondido: responde como se tivesse dado certo e não grava.
    if (dto.website) return { ok: true };
    this.throttle(ip ?? 'desconhecido');
    const { website: _w, ...data } = dto;
    const lead = await this.repo.save(
      this.repo.create({
        ...data,
        phone: data.phone || null,
        company: data.company || null,
        city: data.city || null,
        message: data.message || null,
        source: data.source || 'site',
        units: data.units ?? null,
        condominiums: data.condominiums ?? null,
        measurementTypes: [...new Set(data.measurementTypes ?? [])],
        utilities: [...new Set(data.utilities ?? [])],
        profile: data.profile ?? 'outro',
        ip,
      }),
    );
    this.logger.log(`Novo pedido de orçamento: ${lead.name} <${lead.email}>`);
    void this.notify(lead);
    return { ok: true };
  }

  list() {
    return this.repo.find({ order: { createdAt: 'DESC' }, take: 500 });
  }

  async update(id: string, dto: UpdateLeadDto) {
    const lead = await this.repo.findOneBy({ id });
    if (!lead) throw new NotFoundException('Pedido não encontrado');
    if (dto.status) lead.status = dto.status;
    if (dto.notes !== undefined) lead.notes = dto.notes || null;
    return this.repo.save(lead);
  }

  private throttle(ip: string) {
    const now = Date.now();
    const recent = (this.hits.get(ip) ?? []).filter((t) => now - t < 10 * 60_000);
    if (recent.length >= 5) throw new HttpException('Muitos pedidos seguidos. Tente de novo em alguns minutos.', HttpStatus.TOO_MANY_REQUESTS);
    recent.push(now);
    this.hits.set(ip, recent);
    if (this.hits.size > 5000) this.hits.clear();
  }

  /** Avisa a equipe por e-mail (LEADS_EMAIL_TO, ou ADMIN_EMAIL). Sem SMTP, fica só no painel. */
  private async notify(lead: Lead) {
    const to = this.config.get<string>('leads.emailTo');
    if (!to || !this.mailer.configured) return;
    const rows: [string, string | null][] = [
      ['Nome', lead.name],
      ['E-mail', lead.email],
      ['Telefone', lead.phone],
      ['Empresa / condomínio', lead.company],
      ['Perfil', PROFILE_LABEL[lead.profile] ?? lead.profile],
      ['Cidade', lead.city],
      ['Condomínios atendidos', lead.condominiums != null ? String(lead.condominiums) : null],
      ['Unidades / medidores', lead.units != null ? String(lead.units) : null],
      ['Como mede hoje', lead.measurementTypes.map((m) => MEASUREMENT_LABEL[m] ?? m).join(', ') || null],
      ['Quer monitorar', lead.utilities.map((u) => UTILITY_LABEL[u] ?? u).join(', ') || null],
      ['Mensagem', lead.message],
    ];
    const filled = rows.filter((r): r is [string, string] => !!r[1]);
    const html =
      `<h2 style="font-family:sans-serif">Novo pedido de orçamento pelo site</h2>` +
      `<table style="font-family:sans-serif;font-size:14px;border-collapse:collapse">` +
      filled.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#666;vertical-align:top">${k}</td><td style="padding:4px 0;white-space:pre-wrap">${esc(v)}</td></tr>`).join('') +
      `</table><p style="font-family:sans-serif;font-size:13px;color:#666">Também está no painel, em Plataforma › Pedidos de orçamento.</p>`;
    try {
      await this.mailer.send({
        to,
        subject: `Orçamento: ${lead.company || lead.name}`,
        html,
        text: filled.map(([k, v]) => `${k}: ${v}`).join('\n'),
      });
    } catch (e) {
      this.logger.warn(`E-mail do pedido de orçamento não enviado: ${(e as Error).message}`);
    }
  }
}
