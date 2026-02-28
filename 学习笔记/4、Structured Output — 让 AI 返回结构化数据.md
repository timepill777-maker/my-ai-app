# Structured Output — 让 AI 返回结构化数据

> 第 2.5 阶段的核心学习内容

---

## 为什么需要 Structured Output

在前两个阶段中，AI 返回的都是**自由文本**。前端直接把文字显示在气泡里就行。但如果你想让 AI 的输出驱动 UI 渲染（比如卡片、图表、表格），自由文本就不够用了——你需要 AI 返回**结构化的 JSON**，前端才能精确地拿到每个字段来渲染。

```
自由文本模式（前两个阶段）：
  AI 返回 → "北京今天 18°C，晴天，湿度 35%"  → 前端只能原样显示

结构化输出模式（本阶段）：
  AI 返回 → { temperature: 18, condition: "晴", humidity: 35 }  → 前端用卡片精确渲染
```

---

## AI SDK 提供的方案（以及踩坑）

### 理论上的方案：`generateObject` / `streamObject`

AI SDK v6 提供了两个专门函数：

```typescript
// 非流式：等全部生成完再返回
const result = await generateObject({
  model: ...,
  schema: z.object({ ... }),  // Zod schema 定义返回结构
  prompt: '...',
});
result.object; // 类型安全的完整对象

// 流式：边生成边返回，前端能看到字段逐步填充
const result = streamObject({
  model: ...,
  schema: z.object({ ... }),
  prompt: '...',
});
return result.toTextStreamResponse(); // 纯 JSON 文本流
```

这两个函数底层使用 `response_format: json_schema`（OpenAI 的 JSON Mode），让模型直接输出符合 schema 的 JSON。

### 实际踩坑：DeepSeek 不支持 JSON Mode

```
AI_APICallError: This response_format type is unavailable now
```

DeepSeek 通过 OpenAI 兼容接口提供服务，但**不支持 `response_format: json_schema`**。`generateObject` 和 `streamObject` 都会触发这个错误。

> 注意：`generateObject` 和 `streamObject` 在 AI SDK v6 中已被标记为 **deprecated**，官方推荐使用 `generateText` / `streamText` + `output: Output.object({ schema })` 替代。但 `Output.object()` 底层同样使用 `response_format`，因此在 DeepSeek 上同样不可用。

### 解决方案：用 Tool Calling 实现结构化输出

这实际上就是 `generateObject` 内部的另一种实现模式（`mode: 'tool'`），只是在 v6 中需要手动实现：

**核心思想**：定义一个"提交分析结果"的 tool，它的 `inputSchema` 就是我们期望的输出结构，然后用 `toolChoice: 'required'` 强制模型必须调用这个 tool。模型为了满足 tool 调用，会生成符合 schema 的 JSON 参数。

```typescript
const result = streamText({
  model: dashscope.chat('deepseek-chat'),
  system: 'You are a text analysis assistant. You MUST call the analyzeText tool.',
  prompt: `Analyze: ${text}`,
  tools: {
    analyzeText: {
      description: 'Submit the structured analysis result.',
      inputSchema: analysisSchema,  // Zod schema = 输出结构
      // 没有 execute → 只需要 AI 生成 JSON 参数，不需要执行
    },
  },
  toolChoice: 'required',    // 强制调用 tool
  stopWhen: stepCountIs(1),  // 调完就停
});
```

**数据流**：
```
用户输入文本
  → AI 被强制调用 analyzeText tool
  → AI 生成符合 schema 的 JSON 参数
  → 后端从 fullStream 提取 tool-input-delta → 纯 JSON 文本流
  → 前端 useObject 消费流 → 渐进式渲染卡片 UI
```

---

## 后端实现

### 完整代码

```typescript
// src/app/api/analyze/route.ts
import { createOpenAI } from '@ai-sdk/openai';
import { streamText, stepCountIs } from 'ai';
import { z } from 'zod';

const dashscope = createOpenAI({
  baseURL: process.env.OPENAI_BASE_URL,
  apiKey: process.env.OPENAI_API_KEY,
});

// Zod schema 定义 AI 返回的结构 — 每个字段都有 .describe() 帮助 AI 理解
const analysisSchema = z.object({
  summary: z.string().describe('A concise summary in 1-2 sentences'),
  sentiment: z.object({
    label: z.enum(['positive', 'negative', 'neutral', 'mixed']),
    score: z.number().min(0).max(1).describe('Confidence score from 0 to 1'),
    explanation: z.string().describe('Brief explanation of the sentiment'),
  }),
  keywords: z.array(z.string()).describe('4-8 key terms from the text'),
  topics: z.array(z.string()).describe('2-4 main topics covered'),
  stats: z.object({
    characterCount: z.number(),
    wordCount: z.number(),
    sentenceCount: z.number(),
  }),
  language: z.string().describe('Detected language, e.g. 中文, English'),
});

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
  // streamText 的 fullStream 包含 tool-input-delta 事件，提取其中的 JSON 碎片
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
```

### 关键设计决策

**1. 为什么用 `streamText` + tool 而不是 `streamObject`？**

因为 DeepSeek 不支持 `response_format: json_schema`。Tool calling 是另一种让 AI 输出结构化数据的方式，DeepSeek 完美支持。本质上，`generateObject({ mode: 'tool' })` 在老版 AI SDK 中就是这么做的。

**2. 为什么手动构造 `ReadableStream`？**

`streamText` 的 `toTextStreamResponse()` 返回的是 AI SDK 的 UI message stream 格式（包含 `data:` 前缀和多种事件类型），但 `experimental_useObject` 期望的是**纯 JSON 文本流**。所以我们需要：
1. 遍历 `result.fullStream`
2. 只提取 `tool-input-delta` 事件中的 JSON 碎片（`part.delta`）
3. 拼接成纯文本流返回

**3. `toolChoice: 'required'` + `stopWhen: stepCountIs(1)`**

- `toolChoice: 'required'`：强制 AI 必须调用 tool，不允许返回纯文本
- `stopWhen: stepCountIs(1)`：调完一次 tool 就停，不需要多步推理

---

## 前端实现

### `experimental_useObject` Hook

这是本阶段引入的新 Hook，来自 `@ai-sdk/react`：

```typescript
import { experimental_useObject as useObject } from '@ai-sdk/react';

const { submit, object, isLoading, error, stop } = useObject({
  api: '/api/analyze',     // 后端 API 地址
  schema: analysisSchema,  // Zod schema，用于类型推断
});

// submit 发送请求
submit({ text: '要分析的文本' });

// object 是 DeepPartial<AnalysisResult>
// 流式返回时，字段逐步填充：
//   第 1 秒: { summary: "这款耳..." }
//   第 2 秒: { summary: "这款耳机...", sentiment: { label: "positive" } }
//   第 3 秒: { summary: "...", sentiment: { label: "positive", score: 0.95, ... }, keywords: ["音质", ...] }
```

### 与 `useChat` 的区别

| | `useChat` | `experimental_useObject` |
|---|---|---|
| **返回** | 消息列表 `messages[]` | 单个结构化对象 `object` |
| **场景** | 多轮对话 | 一次性生成结构化数据 |
| **渲染** | 遍历 messages，按 part 类型渲染 | 直接用 object 字段渲染 UI |
| **状态** | `status: ready/submitted/streaming/error` | `isLoading: boolean` + `error` |
| **流式** | 文字逐字出现 | JSON 字段逐步填充 |

### `DeepPartial<T>` 类型的作用

因为数据是流式到达的，在中间状态下，对象是**不完整**的。比如 `object.sentiment` 可能还没到达，是 `undefined`。AI SDK 用 `DeepPartial<T>` 类型表示这种情况：

```typescript
// 完整类型
type AnalysisResult = {
  summary: string;
  sentiment: { label: string; score: number; explanation: string };
};

// DeepPartial 版本 — 所有字段都变成可选
type PartialResult = {
  summary?: string;
  sentiment?: { label?: string; score?: number; explanation?: string };
};
```

前端渲染时需要做空值检查：
```tsx
{object.summary && <div>{object.summary}</div>}
{object.sentiment?.label && <div>{sentimentConfig[object.sentiment.label].emoji}</div>}
{object.stats?.characterCount != null && <div>{object.stats.characterCount}</div>}
```

---

## `fullStream` 事件类型对照（AI SDK v6）

```typescript
type TextStreamPart = 
  | { type: 'text-start'; id: string }
  | { type: 'text-delta'; id: string; text: string }
  | { type: 'text-end'; id: string }
  | { type: 'tool-input-start'; id: string; toolName: string }
  | { type: 'tool-input-delta'; id: string; delta: string }  // ← 我们提取这个
  | { type: 'tool-input-end'; id: string }
  | { type: 'tool-call'; ... }    // tool 调用完成
  | { type: 'tool-result'; ... }  // tool 执行结果
  | { type: 'start-step'; ... }
  | { type: 'finish-step'; ... }
  | ...
```

注意 v6 的命名变化（对比之前的 UI message stream 事件名）：

| 场景 | UI Message Stream（toUIMessageStreamResponse） | fullStream |
|------|----------------------------------------------|------------|
| Tool 参数开始 | `tool-input-start` | `tool-input-start` |
| Tool 参数碎片 | `tool-input-delta` + `inputTextDelta` | `tool-input-delta` + `delta` |

---

## 踩坑记录

### 1. `generateObject` → `"response_format type is unavailable"`

DeepSeek 不支持 OpenAI 的 JSON Mode。这不是 AI SDK 的 bug，而是 DeepSeek API 的限制。

### 2. `output` vs `Output`（大小写）

```typescript
// 错误：Export output doesn't exist in target module
import { streamText, output } from 'ai';

// 正确：命名空间导出为大写 Output
import { streamText, Output } from 'ai';
Output.object({ schema: analysisSchema });
```

### 3. `tool-call-delta` → `tool-input-delta`

旧版 AI SDK 的 fullStream 事件名是 `tool-call-delta`（带 `argsTextDelta`），v6 改为 `tool-input-delta`（带 `delta`）。查看 `TextStreamPart` 类型定义是最可靠的方式。

### 4. `generateObject` / `streamObject` 已 deprecated

v6 的 `.d.ts` 中标注：

```
@deprecated Use `generateText` with an `output` setting instead.
```

但 `Output.object()` 底层同样使用 `response_format`，所以对 DeepSeek 无效。Tool calling 方案是唯一可行的通用方案。

---

## 这一步学到的新模式

| 模式 | 说明 |
|------|------|
| **Schema 即契约** | 一个 Zod schema 同时服务于：后端参数校验、AI 输出结构定义、前端类型推断 |
| **Tool Calling = 结构化输出** | 把 tool 的 inputSchema 当作输出 schema，`toolChoice: 'required'` 强制生成 |
| **`experimental_useObject`** | 专用于消费结构化 JSON 流的 Hook，object 字段逐步填充 |
| **`DeepPartial<T>`** | 流式场景下的类型安全，所有字段可选 |
| **自定义 ReadableStream** | 从 fullStream 提取特定事件类型，转换为前端期望的格式 |
| **渐进式渲染** | 利用 partial object，字段到达就立即渲染对应的 UI 卡片 |

---

## 示例 API 返回

```json
{
  "summary": "用户对这款耳机的音质、佩戴舒适度和降噪效果都给予了高度评价，整体体验非常满意。",
  "sentiment": {
    "label": "positive",
    "score": 0.95,
    "explanation": "文本中使用了"非常惊喜"、"很舒适"、"很出色"等强烈正面词汇。"
  },
  "keywords": ["耳机", "音质", "佩戴", "舒适", "降噪效果", "出色", "惊喜"],
  "topics": ["耳机使用体验", "产品性能评价", "音频设备"],
  "stats": { "characterCount": 26, "wordCount": 26, "sentenceCount": 3 },
  "language": "中文"
}
```
