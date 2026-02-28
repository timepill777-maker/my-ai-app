# 服务端 Tool 与多工具协作（阶段 2.2）

> 在上一阶段，我们实现了一个**客户端 Tool**（changeBackgroundColor）。这一节添加一个**服务端 Tool**（getWeather），理解两者的核心区别，并学习 `stopWhen` 如何让 AI 具备多步推理能力。

---

## 一句话概括这次改动

在后端 `route.ts` 新增一个带 `execute` 函数的 `getWeather` tool，加上 `stopWhen: stepCountIs(3)` 实现多步推理；前端 `page.tsx` 新增天气卡片渲染。

---

## 核心概念：客户端 Tool vs 服务端 Tool

| | `changeBackgroundColor`（客户端） | `getWeather`（服务端） |
|---|---|---|
| 有 `execute` 函数？ | **没有** | **有** |
| 谁执行？ | **浏览器**（前端 JS） | **Node.js 服务器**（后端） |
| AI 能直接拿到结果？ | 不能，要等前端 `addToolOutput` 回传 | **能，`execute` 返回值直接传回给 AI** |
| 需要几次请求？ | **2 次**（第 1 次拿 tool_call，第 2 次回传结果） | **1 次**（全在服务端完成） |
| 适合做什么？ | 操作 DOM、播放动画等浏览器行为 | 调 API、查数据库、文件读写等服务端操作 |

**判断标准很简单**：这个操作需要浏览器环境吗？
- 需要（改 DOM、调摄像头） → 客户端 Tool（不写 `execute`）
- 不需要（调 API、查数据库） → 服务端 Tool（写 `execute`）

---

## 后端改动详解（route.ts）

### 改动 1：新增 `getWeather` 服务端 Tool

```typescript
tools: {
  // ---- 客户端 Tool：没有 execute，前端负责执行 ----
  changeBackgroundColor: {
    description: 'Change the background color of the webpage...',
    inputSchema: z.object({
      color: z.string().describe('CSS color value, e.g. #ff0000, red, rgb(255,0,0)'),
    }),
    // 注意：没有 execute！这意味着"我只是告诉 AI 有这个能力，但执行权交给前端"
  },

  // ---- 服务端 Tool：有 execute，服务端自动执行 ----
  getWeather: {
    description: 'Get current weather information for a city...',
    inputSchema: z.object({
      city: z.string().describe('City name, e.g. 北京, 上海, New York'),
    }),
    execute: async ({ city }) => {
      // 这个函数在 Node.js 服务器上运行
      // 学习阶段用模拟数据，后续可替换为真实天气 API
      const mockData = {
        '北京': { temperature: 18, condition: '晴', humidity: 35, wind: '北风 3级' },
        '上海': { temperature: 22, condition: '多云', humidity: 65, wind: '东风 2级' },
        // ...更多城市
      };
      const weather = mockData[city] ?? { /* 随机生成 */ };
      return { city, ...weather };
      // ↑ 这个返回值会直接传回给 AI，AI 能看到并基于它生成回复
    },
  },
},
```

**关键洞察**：`execute` 的返回值就是 AI 看到的 "tool 执行结果"。AI 会基于这个结果继续思考并生成自然语言回复。

### 改动 2：添加 `stopWhen: stepCountIs(3)`

```typescript
import { streamText, stepCountIs } from 'ai';

const result = streamText({
  // ...其他配置
  stopWhen: stepCountIs(3),
});
```

**这是让 AI 具备多步推理能力的关键。** 没有它，AI 调完 tool 就结束了，不会继续说话。

`stepCountIs(3)` 是 AI SDK v6 的新 API（替代了 v5 的 `maxSteps`），意思是"最多执行 3 个步骤后停止"。

一个典型的 3 步流程：

```
Step 1: AI 决定调用 getWeather({city: "北京"})
Step 2: 服务端执行 execute，拿到 {temperature: 18, condition: "晴"...}
Step 3: AI 看到结果，生成自然语言 "北京今天 18°C，天气晴朗..."
```

**所有步骤都在一次 HTTP 请求内完成，前端不需要做任何额外操作。**

---

## 前端改动详解（page.tsx）

### 新增天气卡片渲染

在 `m.parts.map()` 的渲染逻辑中，新增处理 `tool-getWeather` 类型的 part：

```tsx
if (part.type === 'tool-getWeather') {
  // 检查 output 是否已经存在（服务端 tool 执行完后会有 output）
  const output = 'output' in part
    ? (part.output as WeatherResult)
    : null;

  if (!output) {
    // 还没执行完 → 显示加载状态
    return <span>正在查询天气...</span>;
  }

  // 执行完了 → 渲染天气卡片
  return (
    <div className="weather-card">
      <div>📍 {output.city}</div>
      <div>{output.temperature}°C  {output.condition}</div>
      <div>💧 湿度 {output.humidity}% · 🌬️ {output.wind}</div>
    </div>
  );
}
```

**关键点**：
- `'output' in part` — 服务端 tool 执行完后，part 上会出现 `output` 字段（就是 `execute` 的返回值）
- **不需要 `addToolOutput`** — 和客户端 tool 不同，服务端 tool 的结果已经通过流传回来了
- **不需要新的 `useEffect`** — 服务端 tool 不需要前端执行任何逻辑，只需要展示结果

---

## 两种 Tool 的完整数据流对比

### 客户端 Tool（changeBackgroundColor）— 需要 2 次请求

```
用户: "把背景改成红色"
  → [请求 1] POST /api/chat
  → 后端发给 DeepSeek（带 tools 菜单）
  → DeepSeek 返回 tool_call: changeBackgroundColor({color: "red"})
  → 后端流式返回给前端
  → 前端 useEffect 检测到 part.type === 'tool-changeBackgroundColor'
  → 执行 document.body.style.backgroundColor = "red"
  → 调用 addToolOutput() → part.state 变为 'output-available'
  → sendAutomaticallyWhen 检测到 → 自动触发
  → [请求 2] POST /api/chat（这次带上 tool 执行结果）
  → DeepSeek 看到结果 → 回复 "已将背景改为红色"
  → 前端渲染文字
```

### 服务端 Tool（getWeather）— 只需要 1 次请求

```
用户: "北京天气怎么样"
  → [请求 1] POST /api/chat
  → 后端发给 DeepSeek（带 tools 菜单）
  → DeepSeek 返回 tool_call: getWeather({city: "北京"})
  → 后端立刻执行 execute({city: "北京"})
  → 拿到结果 {temperature: 18, condition: "晴"...}
  → 结果传回给 DeepSeek（这是 stepCountIs 控制的第 2 步）
  → DeepSeek 看到结果 → 生成 "北京今天 18°C，晴天"（第 3 步）
  → 后端把 tool 结果 + 文字回复一起流式返回给前端
  → 前端渲染天气卡片 + 文字
```

**核心区别**：服务端 tool 的整个"调用 → 执行 → AI 处理结果"循环都在后端完成，前端只负责渲染最终结果。

---

## `sendAutomaticallyWhen` 与 `stopWhen` 的分工

这两个配置解决的是同一个问题：**AI 调完 tool 后怎么继续？** 但针对的场景不同：

| | `sendAutomaticallyWhen`（前端） | `stopWhen: stepCountIs(N)`（后端） |
|---|---|---|
| 在哪里生效？ | 浏览器（`useChat` 配置） | 服务器（`streamText` 配置） |
| 服务于哪种 tool？ | **客户端 tool**（没有 execute） | **服务端 tool**（有 execute） |
| 做了什么？ | 检测到 tool 执行完（output-available），自动发新请求 | 允许服务端在一次请求内多次调用 tool 并处理结果 |
| 为什么需要？ | 客户端 tool 的结果在浏览器里，必须回传给后端 | 服务端 tool 结果已在后端，但需要告诉 AI "你可以继续" |

---

## API 变化备注：maxSteps → stopWhen

在 AI SDK v5 中，多步推理用的是 `maxSteps: 3`。在 v6 中，这个 API 被替换为更灵活的 `stopWhen`：

```typescript
// v5 写法（已废弃）
streamText({ maxSteps: 3 });

// v6 写法
import { stepCountIs } from 'ai';
streamText({ stopWhen: stepCountIs(3) });
```

`stopWhen` 更强大，因为你可以组合多种停止条件：

```typescript
import { stepCountIs, hasToolCall } from 'ai';

// 最多 5 步，或者当 AI 调用了 finalAnswer 工具时停止
stopWhen: [stepCountIs(5), hasToolCall('finalAnswer')]
```

---

## 概念速查表（新增）

| 概念 | 通俗解释 |
|---|---|
| **服务端 Tool** | 带 `execute` 函数的 tool，在 Node.js 服务器上运行，AI 直接拿到结果 |
| **客户端 Tool** | 不带 `execute` 的 tool，需要前端执行后通过 `addToolOutput` 回传结果 |
| **execute** | tool 的执行函数，返回值就是 AI 看到的 "执行结果" |
| **stopWhen** | v6 新 API，控制 AI 的多步推理上限（替代 v5 的 maxSteps） |
| **stepCountIs(N)** | 一个停止条件：执行了 N 步后停止 |
| **hasToolCall(name)** | 另一个停止条件：当 AI 调用了指定 tool 时停止 |
| **多步推理** | AI 在一次请求内可以：调 tool → 拿结果 → 再调 tool → 再拿结果 → 最终回答 |

---

## 可以试试的对话

1. **"北京天气怎么样"** → 触发服务端 tool，出现天气卡片 + AI 文字总结
2. **"把背景改成天蓝色"** → 触发客户端 tool，背景变色
3. **"北京和上海哪个更热"** → AI 可能调用两次 `getWeather`，然后对比分析（多步推理）
4. **"查一下深圳天气，然后把背景改成适合这个天气的颜色"** → 同时触发两种 tool！
