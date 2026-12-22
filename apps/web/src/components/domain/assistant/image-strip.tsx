import { XIcon } from 'lucide-react';
import { useState } from 'react';
import { imageUrl, type ChatImage } from '@/lib/ai-assistant/images';
import styles from './assistant.module.css';

/** Miniaturas das imagens: na pergunta feita, ampliam no lugar; no campo, saem com um clique. */
export function ImageStrip({ images, onRemove }: { images: ChatImage[]; onRemove?: (index: number) => void }) {
  const [large, setLarge] = useState<number | null>(null);
  return (
    <ul className={styles.images} aria-label="Imagens anexadas">
      {images.map((image, i) => (
        <li key={i} data-large={large === i}>
          {!image.data ? (
            <span className={styles.lostImage}>{image.name} (não guardada: a conversa ficou grande demais)</span>
          ) : onRemove ? (
            <>
              <img src={imageUrl(image)} alt={image.name} />
              <button type="button" className={styles.removeImage} onClick={() => onRemove(i)} aria-label={`Tirar ${image.name}`} title="Tirar">
                <XIcon />
              </button>
            </>
          ) : (
            <button type="button" aria-expanded={large === i} onClick={() => setLarge(large === i ? null : i)} title={large === i ? 'Diminuir' : 'Ampliar'}>
              <img src={imageUrl(image)} alt={image.name} width={image.width} height={image.height} />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
