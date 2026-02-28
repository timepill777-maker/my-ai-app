# Tool Calling 完整链路解析

> 以用户输入「帮我把背景变成天空的颜色」为例，一步步走完整个代码流程。

---

## 第 1 步：你按下「发送」按钮

你在输入框里打字，点击发送。触发的是 `page.tsx` 的表单提交：

```typescript
onSubmit={(e) => {
  e.preventDefault();         // 阻止表单默认刷新页面
  if (input.trim() && !isLoading) {
    sendMessage({ text: input }); // 把文字交给 AI SDK
    setInput('');                  // 清空输入框
  }
}}
```

`sendMessage` 来自 `useChat` 这个 Hook。`useChat` 是 AI SDK 提供的，帮你管理了「发消息、收消息、流式接收」整条链路。

---

## 第 2 步：消息飞到后端

`sendMessage` 内部会通过 `transport`（`DefaultChatTransport({ api: '/api/chat' })`）发一个 HTTP POST 请求到后端。

相当于发了这么一个请求：

```json
POST http://localhost:3000/api/chat

Body: {
  "messages": [
    { "role": "user", "parts": [{ "type": "text", "text": "帮我把背景变成天空的颜色" }] }
  ]
}
```

此时 `status` 变成 `'submitted'`，页面上显示「AI 正在思考...」的动画。

---

## 第 3 步：后端收到请求，发给 DeepSeek

请求到了 `route.ts`，后端从请求体里拿出 `messages`，然后调用 `streamText`：

```typescript
const result = streamText({
  model: dashscope.chat('deepseek-chat'),
  system: 'You are a helpful assistant. You can change the background color...',
  messages: await convertToModelMessages(messages),
  tools: {
    changeBackgroundColor: {
      description: 'Change the background color of the webpage...',
      inputSchema: z.object({
        color: z.string().describe('CSS color value, e.g. #ff0000, red, rgb(255,0,0)'),
      }),
    },
  },
});
```

发给 DeepSeek 的东西有三部分：

| 发给 AI 的内容 | 作用 |
|---|---|
| `system` | 系统人设：「你是一个助手，你能改背景色」|
| `messages` | 对话历史：「用户说了什么」|
| `tools` | 能力清单：「你有一个叫 changeBackgroundColor 的工具可以用」|

**重点是 `tools`**。可以把它理解成一份"菜单"递给 AI：「你有这些工具可以用，参数是什么格式，什么时候该用它」。AI 自己会判断要不要用。

---

## 第 4 步：DeepSeek 思考并决定调用 tool

DeepSeek 收到消息后，它内部的推理过程大致是：

> "用户说'帮我把背景变成天空的颜色'... 这是要改背景色... 我有一个 changeBackgroundColor 工具... 天空的颜色是天蓝色... CSS 值大概是 #87CEEB"

于是 DeepSeek **不是返回纯文字**，而是返回了一个 **tool_call**：

```json
{
  "tool_calls": [{
    "name": "changeBackgroundColor",
    "arguments": { "color": "#87CEEB" }
  }]
}
```

AI 帮你把「天空的颜色」翻译成了具体的 CSS 颜色值 `#87CEEB`。这就是 AI 的智能之处——你不需要知道色值，用自然语言描述就行。

---

## 第 5 步：后端把 tool_call 流式返回给前端

```typescript
return result.toUIMessageStreamResponse();
```

`toUIMessageStreamResponse()` 把 DeepSeek 的响应转成流式 Response，像水流一样一点点传给前端。

前端的 `useChat` 收到这个流后，会自动把它解析成一条消息对象，加入 `messages` 数组。此时 `status` 变成 `'streaming'`。

---

## 第 6 步：前端收到消息 —— 理解 message 和 part

### 什么是 message？

`messages` 是一个数组，里面是所有对话消息。每条消息长这样：

```typescript
{
  id: "msg_abc123",        // 唯一标识
  role: "assistant",       // 谁说的："user"（你）或 "assistant"（AI）
  parts: [ ... ],          // 消息的"零件"列表
}
```

### 什么是 part？

**一条消息可以由多个"零件"(part) 组成**。就像一封邮件里可以有文字、也可以有附件。

对于普通聊天，消息只有一个 text part：

```typescript
// 你说 "你好" 时，消息长这样：
{
  role: "user",
  parts: [
    { type: "text", text: "你好" }    // 只有一个文字零件
  ]
}
```

但当 AI 决定调用 tool 时，消息会包含一个 tool part：

```typescript
// AI 决定改背景色时，消息长这样：
{
  role: "assistant",
  parts: [
    {
      type: "tool-changeBackgroundColor",  // 零件类型 = "tool-" + 工具名
      toolCallId: "call_xyz789",           // 这次调用的唯一 ID
      state: "input-available",            // 状态：参数已就绪
      input: { color: "#87CEEB" }          // AI 填好的参数
    }
  ]
}
```

**part 的 type 命名规则**：`tool-` + 工具名。所以 `changeBackgroundColor` 这个工具对应的 part type 就是 `tool-changeBackgroundColor`。

### part 的 state（状态流转）

一个 tool part 会经历这些状态：

```
input-streaming  →  input-available  →  output-available
  "AI还在想参数"     "参数就绪，可以执行"   "已执行完毕"
```

我们要在 `input-available`（参数就绪）时执行操作。

---

## 第 7 步：useEffect 检测到 tool 调用，执行改色

`messages` 数组变了，触发了 useEffect：

```typescript
useEffect(() => {
  for (const message of messages) {
    for (const part of message.parts) {
      if (
        part.type === 'tool-changeBackgroundColor' &&
        part.state === 'input-available'
      ) {
        if (executedToolCalls.current.has(part.toolCallId)) continue;
        executedToolCalls.current.add(part.toolCallId);

        const { color } = part.input as { color: string };
        document.body.style.backgroundColor = color;
        addToolOutput({
          tool: 'changeBackgroundColor',
          toolCallId: part.toolCallId,
          output: `Background color changed to ${color}`,
        });
      }
    }
  }
}, [messages, addToolOutput]);
```

逐行解释：

1. 两层 for 循环，遍历所有消息的所有 part
2. 找到类型是 `tool-changeBackgroundColor` 且状态是 `input-available` 的 part
3. `executedToolCalls` 是一个 `Set`（集合），检查这个 `toolCallId` 有没有已经执行过。**为什么要防重复？** 因为 React 的 `useEffect` 在 `messages` 每次变化时都会重新跑一遍，如果不防重复，`addToolOutput` 会被调多次
4. 把这个 ID 记下来，标记为"已执行"
5. 从 `part.input` 里取出 `color` 值（`#87CEEB`）
6. `document.body.style.backgroundColor = color` —— **这一行是真正改背景色的代码！** 直接操作浏览器 DOM
7. `addToolOutput` 告诉 AI SDK「这个 tool 我执行完了，结果是 xxx」

**此刻，你的网页背景变成了天蓝色。**

---

## 第 8 步：addToolOutput 触发第二轮请求

`addToolOutput` 把 tool 执行结果填回消息里，part 的 state 变成 `output-available`。

这时候 `sendAutomaticallyWhen` 登场了：

```typescript
sendAutomaticallyWhen: ({ messages }) => {
  const lastMsg = messages.at(-1);
  if (!lastMsg || lastMsg.role !== 'assistant') return false;
  const lastPart = lastMsg.parts.at(-1);
  return lastPart != null && 'state' in lastPart && lastPart.state === 'output-available';
},
```

逻辑是：「看最后一条消息的最后一个 part，如果状态是 `output-available`（tool 已执行完），就自动再发一次请求」。

为什么要再发一次？因为目前 AI 只是下达了"调用工具"的指令，它还没来得及用文字回复你。我们需要把 tool 的执行结果发回给 AI，让它生成一句确认话。

---

## 第 9 步：DeepSeek 收到结果，生成确认文字

第二轮请求到了后端，这次 messages 里多了 tool 的执行结果：

```json
[
  { "role": "user", "content": "帮我把背景变成天空的颜色" },
  { "role": "assistant", "tool_calls": [{ "name": "changeBackgroundColor", "arguments": { "color": "#87CEEB" } }] },
  { "role": "tool", "content": "Background color changed to #87CEEB" }
]
```

DeepSeek 看到 tool 执行成功了，于是生成一段确认文字，比如：

> "好的，已经把背景色改成了天空蓝 (#87CEEB)"

这段文字以 text part 的形式流式返回。

---

## 第 10 步：前端渲染最终结果

现在 `messages` 里有这些内容：

```typescript
messages = [
  {
    role: "user",
    parts: [{ type: "text", text: "帮我把背景变成天空的颜色" }]
  },
  {
    role: "assistant",
    parts: [
      // 零件1：tool 调用记录
      { type: "tool-changeBackgroundColor", state: "output-available", input: { color: "#87CEEB" }, ... },
      // 零件2：AI 的文字回复
      { type: "text", text: "好的，已经把背景色改成了天空蓝 (#87CEEB)" }
    ]
  }
]
```

注意第二条消息有**两个 part**：一个 tool part + 一个 text part。

渲染代码对每个 part 判断类型：
- `text` → 显示文字
- `tool-changeBackgroundColor` → 显示一个绿色小卡片，带颜色色块

最终用户看到的 AI 回复气泡里是：

> [色块] 背景色已改为 #87CEEB
>
> 好的，已经把背景色改成了天空蓝 (#87CEEB)

---

## 概念速查表

| 概念 | 通俗解释 |
|---|---|
| **message** | 一条聊天消息。有 `role`（谁说的）和 `parts`（内容零件） |
| **part** | 消息的"零件"。一条消息可以有多个零件：文字、tool 调用、推理过程等 |
| **part.type** | 零件类型。`"text"` 是文字，`"tool-xxx"` 是工具调用 |
| **part.state** | tool part 的执行状态。`input-available` = 可以执行了，`output-available` = 已执行完 |
| **part.input** | AI 填好的工具参数，比如 `{ color: "#87CEEB" }` |
| **tool** | 一个"能力描述"，告诉 AI「你能做什么、需要什么参数」，AI 自己决定要不要用 |
| **addToolOutput** | 告诉 AI SDK「工具执行完了，结果是...」，把结果回传 |
| **sendAutomaticallyWhen** | 一个判断函数：什么条件下自动再发一次请求给 AI |
| **useChat** | AI SDK 的 React Hook，帮你管理整个聊天流程（发消息、收流、状态管理） |
| **transport** | 告诉 useChat「后端 API 地址是什么」 |
| **status** | 当前状态：`ready`(就绪) → `submitted`(已发) → `streaming`(接收中) → 回到 `ready` |

## 一句话总结

**你说话 → 前端发给后端 → 后端带着"工具菜单"发给 AI → AI 决定用哪个工具并填好参数 → 前端执行工具 → 把结果回传 → AI 用文字确认。**
