import { createOpenAI } from '@ai-sdk/openai';
import { streamText, stepCountIs } from 'ai';
import { z } from 'zod';

const dashscope = createOpenAI({
  baseURL: process.env.OPENAI_BASE_URL,
  apiKey: process.env.OPENAI_API_KEY,
});

const analysisSchema = z.object({
  summary: z
    .string()
    .describe('A concise summary of the text in 1-2 sentences, in the same language as the input'),
  sentiment: z.object({
    label: z
      .enum(['positive', 'negative', 'neutral', 'mixed'])
      .describe('Overall sentiment of the text'),
    score: z
      .number()
      .min(0)
      .max(1)
      .describe('Confidence score from 0 to 1'),
    explanation: z
      .string()
      .describe('Brief explanation of why this sentiment was detected, in the same language as the input'),
  }),
  keywords: z
    .array(z.string())
    .describe('4-8 key terms or phrases extracted from the text'),
  topics: z
    .array(z.string())
    .describe('2-4 main topics or themes covered, in the same language as the input'),
  stats: z.object({
    characterCount: z.number().describe('Total character count'),
    wordCount: z.number().describe('Approximate word count (for Chinese, count characters as words)'),
    sentenceCount: z.number().describe('Number of sentences'),
  }),
  language: z
    .string()
    .describe('Detected language of the text, e.g. 中文, English, 日本語'),
});

export type AnalysisResult = z.infer<typeof analysisSchema>;

export async function POST(req: Request) {
  const { text }: { text: string } = await req.json();

  const result = streamText({
    model: dashscope.chat('deepseek-chat'),
    system: `You are a text analysis assistant. When the user provides text, you MUST call the analyzeText tool with the analysis results. Do not respond with plain text.`,
    prompt: `Analyze the following text:\n\n${text}`,
    tools: {
      analyzeText: {
        description: 'Submit the structured analysis result for the given text.',
        inputSchema: analysisSchema,
      },
    },
    toolChoice: 'required',
    stopWhen: stepCountIs(1),
  });

  // experimental_useObject 期望接收纯 JSON 文本流（text/plain）
  // streamText 的 fullStream 包含 tool-call-delta 事件，提取其中的 JSON 碎片
  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      try {
        for await (const part of result.fullStream) {
          if (part.type === 'tool-input-delta') {
            controller.enqueue(encoder.encode(part.delta));
          }
        }
      } catch (err) {
        console.error('[analyze stream error]', err);
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
