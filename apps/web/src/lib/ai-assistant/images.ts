/** Imagens anexadas à conversa: formato, limites e o que vai junto em cada pergunta (puro). */

import { z } from 'zod';

/** Sempre JPEG: o navegador converte, e é o formato que todos os modelos leem. */
export const IMAGE_TYPE = 'image/jpeg';
/** Maior lado, em pixels. Acima disto os modelos reduzem a imagem de qualquer jeito. */
export const IMAGE_SIDE = 1568;
export const MAX_IMAGES = 4;
/** Imagens de perguntas anteriores voltam junto, das mais novas para as mais antigas, até este total. */
export const MAX_SENT_IMAGES = 6;
export const MAX_IMAGE_BYTES = 450_000;
const MAX_IMAGE_CHARS = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;

export interface ChatImage {
  name: string;
  /** JPEG em base64. Vazio quando a conversa ficou grande demais para guardá-la. */
  data: string;
  width: number;
  height: number;
}

export const chatImageSchema = z.object({
  name: z.string().max(200),
  // Todo JPEG começa pelos bytes FF D8 FF, que em base64 dão "/9j/".
  data: z.string().min(100).max(MAX_IMAGE_CHARS).regex(/^\/9j\/[A-Za-z0-9+/]+={0,2}$/),
  width: z.number().int().positive().max(IMAGE_SIDE),
  height: z.number().int().positive().max(IMAGE_SIDE),
});

export const imageUrl = (image: ChatImage) => `data:${IMAGE_TYPE};base64,${image.data}`;

/** A pergunta de quem só anexou a imagem. */
export const questionForImages = (count: number) => (count === 1 ? 'Analise esta imagem' : 'Analise estas imagens');

/** Tira as imagens mais antigas até o total caber. Mexe só em quem perde imagem. */
export function withinImageLimit<T extends { images?: ChatImage[] }>(messages: readonly T[], limit = MAX_SENT_IMAGES): T[] {
  let left = limit;
  return messages
    .toReversed()
    .map((message) => {
      if (!message.images) return message;
      const kept = left > 0 ? message.images.filter((image) => image.data).slice(0, left) : [];
      left -= kept.length;
      return { ...message, images: kept.length > 0 ? kept : undefined };
    })
    .toReversed();
}

/** Conversa com imagens demais para o histórico: as mais antigas ficam só com o nome. */
export function fitImages<T extends { images?: ChatImage[] }>(turns: readonly T[], maxChars: number): T[] {
  let size = JSON.stringify(turns).length;
  return turns.map((turn) => {
    if (size <= maxChars || !turn.images?.length) return turn;
    size -= turn.images.reduce((total, image) => total + image.data.length, 0);
    return { ...turn, images: turn.images.map((image) => ({ ...image, data: '' })) };
  });
}
