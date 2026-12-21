import { NextResponse } from 'next/server';
import type { AiProviderError } from './providers';

/**
 * Erro do provedor de IA como resposta das nossas rotas.
 *
 * Um 401 daqui significaria "sessão expirada": `api()` apaga a sessão e volta ao login.
 * Chave de IA recusada é erro da chave, não da sessão, e por isso sai como 422.
 */
export function providerErrorResponse(error: AiProviderError) {
  const status = error.status === 401 ? 422 : error.status;
  return NextResponse.json({ message: error.message, error: 'AiProviderError', statusCode: status }, { status });
}
