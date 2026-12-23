import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { knowledgeChunks, knowledgeDocuments } from '../db/schema.ts';
import { cosineSimilarity, generateEmbedding, getGeminiClient } from '../lib/gemini.ts';

export function chunkText(text: string, maxChars = 700, overlap = 120): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const paragraphs = cleaned.split(/\n\s*\n/);
  const chunks: string[] = [];
  let current = '';

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;

    if ((current + '\n\n' + trimmed).length <= maxChars) {
      current = current ? `${current}\n\n${trimmed}` : trimmed;
    } else {
      if (current) {
        chunks.push(current);
        const tail = current.slice(Math.max(0, current.length - overlap));
        current = `${tail}\n\n${trimmed}`;
      } else {
        // Paragraph itself is longer than maxChars — split by window
        let start = 0;
        while (start < trimmed.length) {
          chunks.push(trimmed.slice(start, start + maxChars));
          start += maxChars - overlap;
        }
        current = '';
      }
    }
  }
  if (current.trim()) {
    chunks.push(current.trim());
  }
  return chunks;
}

export function lexicalScore(query: string, content: string): number {
  const qTokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);
  if (!qTokens.length) return 0;
  const hay = content.toLowerCase();
  let matches = 0;
  for (const token of qTokens) {
    if (hay.includes(token)) matches += 1;
  }
  return matches / qTokens.length;
}

export async function extractTextFromPdfBase64(base64Data: string, fileName: string): Promise<string> {
  const ai = getGeminiClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: [
      {
        type: 'document',
        mime_type: 'application/pdf',
        data: base64Data,
      },
      {
        type: 'text',
        text: `Extract all readable policy text, headings, bullet points, numbers, and FAQ answers verbatim from the attached document (${fileName}). Preserve section structure using plain text. Do not invent content.`,
      },
    ],
    store: false,
  });
  return interaction.output_text?.trim() || '';
}

export async function indexKnowledgeDocument(params: {
  title: string;
  category: string;
  fileName: string;
  mimeType: string;
  content: string;
  uploadedByUserId: number | null;
}) {
  const chunks = chunkText(params.content);
  const [doc] = await db
    .insert(knowledgeDocuments)
    .values({
      title: params.title,
      category: params.category,
      fileName: params.fileName,
      mimeType: params.mimeType,
      content: params.content,
      chunkCount: chunks.length,
      status: 'processing',
      uploadedByUserId: params.uploadedByUserId,
    })
    .returning();

  try {
    let embeddedCount = 0;
    for (let i = 0; i < chunks.length; i++) {
      const chunkContent = chunks[i];
      let embedding: number[] = [];
      try {
        embedding = await generateEmbedding(`${params.title}\n${chunkContent}`);
        if (embedding.length > 0) embeddedCount += 1;
      } catch (err) {
        console.warn(`Embedding generation failed for chunk ${i} of doc ${doc.id}:`, err);
      }
      await db.insert(knowledgeChunks).values({
        documentId: doc.id,
        chunkIndex: i,
        content: chunkContent,
        embedding,
        tokenCount: Math.ceil(chunkContent.length / 4),
      });
    }

    const [updated] = await db
      .update(knowledgeDocuments)
      .set({
        status: 'indexed',
        chunkCount: chunks.length,
        updatedAt: new Date(),
      })
      .where(eq(knowledgeDocuments.id, doc.id))
      .returning();

    return { document: updated, embeddedCount };
  } catch (err) {
    await db
      .update(knowledgeDocuments)
      .set({ status: 'failed', updatedAt: new Date() })
      .where(eq(knowledgeDocuments.id, doc.id));
    throw err;
  }
}

export async function searchKnowledgeBase(
  query: string,
  topK = 4,
): Promise<Array<{ documentId: number; title: string; category: string; snippet: string; score: number }>> {
  const rows = await db
    .select({
      chunkId: knowledgeChunks.id,
      documentId: knowledgeDocuments.id,
      title: knowledgeDocuments.title,
      category: knowledgeDocuments.category,
      content: knowledgeChunks.content,
      embedding: knowledgeChunks.embedding,
    })
    .from(knowledgeChunks)
    .innerJoin(knowledgeDocuments, eq(knowledgeChunks.documentId, knowledgeDocuments.id))
    .where(eq(knowledgeDocuments.status, 'indexed'));

  if (!rows.length) return [];

  let queryEmbedding: number[] = [];
  try {
    queryEmbedding = await generateEmbedding(query);
  } catch (err) {
    console.warn('Query embedding failed, falling back to lexical retrieval:', err);
  }

  const scored = rows.map((row) => {
    const embScore =
      queryEmbedding.length > 0 && Array.isArray(row.embedding) && row.embedding.length === queryEmbedding.length
        ? cosineSimilarity(queryEmbedding, row.embedding)
        : 0;
    const lexScore = lexicalScore(query, `${row.title} ${row.content}`);
    const combined = embScore > 0 ? embScore * 0.78 + lexScore * 0.22 : lexScore;
    return {
      documentId: row.documentId,
      title: row.title,
      category: row.category,
      snippet: row.content,
      score: Number(combined.toFixed(4)),
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.filter((item) => item.score > 0.12).slice(0, topK);
}
