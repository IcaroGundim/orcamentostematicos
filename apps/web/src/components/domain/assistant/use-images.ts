'use client';

import { useCallback, useRef, useState } from 'react';
import { IMAGE_SIDE, IMAGE_TYPE, MAX_IMAGE_BYTES, MAX_IMAGES, type ChatImage } from '@/lib/ai-assistant/images';

export const ACCEPTED_IMAGES = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif';

const toBlob = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('sem imagem'))), IMAGE_TYPE, quality));

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  // Em pedaços: o navegador limita quantos argumentos uma chamada aceita.
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Reduz e converte no próprio navegador: a foto original não sai do computador da pessoa. */
export async function readImage(file: File): Promise<ChatImage> {
  const source = await createImageBitmap(file);
  try {
    let scale = Math.min(1, IMAGE_SIDE / Math.max(source.width, source.height));
    for (;;) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      const brush = canvas.getContext('2d')!;
      // Fundo transparente viraria preto em JPEG.
      brush.fillStyle = '#fff';
      brush.fillRect(0, 0, canvas.width, canvas.height);
      brush.imageSmoothingQuality = 'high';
      brush.drawImage(source, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.92, 0.85, 0.75, 0.6]) {
        const blob = await toBlob(canvas, quality);
        if (blob.size <= MAX_IMAGE_BYTES) return { name: file.name.slice(0, 200) || 'imagem', data: await base64(blob), width: canvas.width, height: canvas.height };
      }
      scale *= 0.75;
    }
  } finally {
    source.close();
  }
}

/** As imagens escolhidas para a próxima pergunta. */
export function useImages() {
  const [images, show] = useState<ChatImage[]>([]);
  /** O que vale agora: duas imagens coladas em seguida não podem se perder uma da outra. */
  const now = useRef(images);
  const setImages = useCallback((next: ChatImage[]) => {
    now.current = next;
    show(next);
  }, []);
  const [problem, setProblem] = useState('');
  const [reading, setReading] = useState(0);

  const add = useCallback(async (files: Iterable<File>) => {
    const chosen = [...files];
    if (chosen.length === 0) return;
    setProblem('');
    setReading((n) => n + 1);
    const failed: string[] = [];
    const read = (
      await Promise.all(
        chosen.slice(0, MAX_IMAGES).map((file) =>
          readImage(file).catch(() => {
            failed.push(file.name);
            return null;
          }),
        ),
      )
    ).filter((image) => image !== null);
    const all = [...now.current, ...read];
    if (all.length > MAX_IMAGES || chosen.length > MAX_IMAGES) setProblem(`Cabem ${MAX_IMAGES} imagens por pergunta.`);
    setImages(all.slice(0, MAX_IMAGES));
    if (failed.length > 0) setProblem(`Não deu para ler ${failed.map((name) => `“${name}”`).join(', ')}. Use uma imagem PNG, JPG ou WebP.`);
    setReading((n) => n - 1);
  }, [setImages]);

  const remove = useCallback((index: number) => {
    setProblem('');
    setImages(now.current.filter((_, i) => i !== index));
  }, [setImages]);
  const clear = useCallback(() => {
    setProblem('');
    setImages([]);
  }, [setImages]);
  return { images, problem, reading: reading > 0, add, remove, clear };
}

export const imageFiles = (data: DataTransfer | null): File[] => [...(data?.files ?? [])].filter((file) => file.type.startsWith('image/'));
