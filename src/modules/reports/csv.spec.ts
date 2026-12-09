import { describe, expect, it } from 'vitest';
import { toCsv } from './csv.js';

describe('toCsv', () => {
  it('usa ; como separador, vírgula decimal e escapa aspas', () => {
    const csv = toCsv([{ nome: 'Apto "1"', consumo: 1.5 }]);
    expect(csv).toBe('﻿nome;consumo\n"Apto ""1""";1,5');
  });
});
