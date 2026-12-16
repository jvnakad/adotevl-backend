import { BadRequestException } from '@nestjs/common';

/** Ponto de foco da foto em % inteiro: 0 = esquerda/topo, 100 = direita/base. Sem escolha: centro. */
export interface PhotoFocus {
  x: number;
  y: number;
}

export const DEFAULT_PHOTO_FOCUS: PhotoFocus = { x: 50, y: 50 };

export const isFocusPercent = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100;

/**
 * Campo multipart `focus` do upload: JSON com um { x, y } por arquivo, na ordem do campo `photos`.
 * Sem o campo: null (todas ficam no centro). Inválido: 400.
 */
export function parsePhotoFocus(raw: unknown, fileCount: number): PhotoFocus[] | null {
  if (raw === undefined || raw === null || raw === '') return null;

  let parsed: unknown;
  try {
    // Multipart só manda texto; campo repetido chega como lista de textos e é recusado
    parsed = typeof raw === 'string' ? JSON.parse(raw) : undefined;
  } catch {
    parsed = undefined;
  }
  if (!Array.isArray(parsed)) {
    throw new BadRequestException('Enquadramento inválido: envie "focus" como uma lista JSON de { "x", "y" }, um item por foto.');
  }
  if (parsed.length !== fileCount) {
    throw new BadRequestException(`Enquadramento inválido: envie um item de "focus" por foto (${fileCount} foto(s), ${parsed.length} item(ns)).`);
  }
  return parsed.map((item) => {
    const { x, y } = (item ?? {}) as Record<string, unknown>;
    if (!isFocusPercent(x) || !isFocusPercent(y)) {
      throw new BadRequestException('Enquadramento inválido: x e y precisam ser números inteiros de 0 a 100.');
    }
    return { x, y };
  });
}
