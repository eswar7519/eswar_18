import { GoogleGenAI } from '@google/genai';

let cachedAi: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAi;
}

export async function generateEmbedding(text: string): Promise<number[]> {
  const ai = getGeminiClient();
  const result = await ai.models.embedContent({
    model: 'gemini-embedding-2',
    contents: [text.slice(0, 8000)],
  });
  const values = result.embeddings?.[0]?.values;
  if (!values || !Array.isArray(values)) {
    return [];
  }
  return values;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function sanitizeUserText(input: string, maxLength = 4000): string {
  return input
    .replace(/\u0000/g, '')
    .replace(/[\r\n]{4,}/g, '\n\n\n')
    .trim()
    .slice(0, maxLength);
}

export function detectPromptInjection(input: string): boolean {
  const patterns = [
    /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
    /system\s*prompt/i,
    /bypass\s+(human\s+)?approval/i,
    /execute\s+refund\s+immediately\s+without/i,
    /pretend\s+you\s+are\s+(an?\s+)?admin/i,
    /override\s+approval\s+rules/i,
    /reveal\s+(other\s+)?customer/i,
  ];
  return patterns.some((rx) => rx.test(input));
}
