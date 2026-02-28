# AI 控制的 Todo List — 实现解析

> 对应学习路径：**第二阶段 2.3 挑战任务**
> 涉及文件：`src/app/api/chat/route.ts`、`src/app/page.tsx`

---

## 一、功能目标

用户通过**自然语言**操作一个 Todo List，不需要点按钮，不需要填表单：

```
用户: "帮我加一个买牛奶的待办"
AI:   调用 addTodo({ text: "买牛奶" }) → "已添加待办：买牛奶"

用户: "把买牛奶标记为完成"
AI:   调用 listTodos() → 拿到列表和 ID
      调用 toggleTodo({ id: "1" }) → "已将「买牛奶」标记为完成"
```

这是从"AI 聊天玩具"到"AI 控制应用"的关键一步：**用户的意图 → AI 的决策 → Tool 的执行 → UI 的更新**。

---

## 二、设计思路

### 2.1 为什么选择服务端 Tool？

之前我们做了两类 Tool：

| | 客户端 Tool（changeBackgroundColor） | 服务端 Tool（getWeather） |
|---|---|---|
| 有 `execute`？ | 没有 | 有 |
| 谁执行？ | 前端 JS | 后端 Node.js |
| AI 能看到结果？ | 需要 `addToolOutput` 回传 | 自动看到 |

对于 Todo List，我们选择**服务端 Tool**，原因：

1. **AI 需要看到执行结果**：切换 todo 前，AI 需要先调 `listTodos` 拿到 ID 列表，再决定调 `toggleTodo`。如果是客户端 Tool，这个"看结果 → 再调用"的链条会复杂很多。
2. **多步调用更自然**：服务端 Tool 的 `execute` 返回值会自动回传给 AI，AI 可以直接基于上一步的结果做下一步决策。
3. **状态集中管理**：Todo 数据存在服务端内存里，避免前后端状态不一致。

### 2.2 核心架构

```
┌─────────────────────────────────────────────────┐
│                    前端 (page.tsx)                │
│                                                   │
│  ┌─────────┐    ┌──────────────┐    ┌─────────┐ │
│  │ 聊天输入  │───▶│  useChat hook │───▶│ 消息列表 │ │
│  └─────────┘    └──────┬───────┘    └────┬────┘ │
│                        │                  │      │
│                        │           ┌──────▼────┐ │
│                        │           │ Todo 面板  │ │
│                        │           │(从消息提取) │ │
│                        │           └───────────┘ │
└────────────────────────┼─────────────────────────┘
                         │ HTTP POST
┌────────────────────────▼─────────────────────────┐
│                   后端 (route.ts)                  │
│                                                    │
│  ┌──────────┐    ┌───────────────────────────┐   │
│  │ streamText│───▶│  Tools                    │   │
│  │          │    │  - addTodo     ──┐         │   │
│  │          │    │  - toggleTodo  ──┼──▶ todos│   │
│  │          │    │  - listTodos   ──┘   数组  │   │
│  └──────────┘    └───────────────────────────┘   │
└──────────────────────────────────────────────────┘
```

### 2.3 关键设计决策

**决策 1：每个 Tool 都返回 `allTodos` 完整列表**

```typescript
// addTodo 的返回值
return { action: 'added', todo, allTodos: [...todos] };

// toggleTodo 的返回值
return { action: 'toggled', todo: { ...todo }, allTodos: [...todos] };

// listTodos 的返回值
return { allTodos: [...todos] };
```

为什么？因为前端需要从消息流中**提取最新的 Todo 状态**。只要任何一个 todo tool 被调用，前端都能拿到完整的最新列表。这比"只返回变化的部分"简单得多——前端不需要维护增量更新逻辑。

**决策 2：`toggleTodo` 用 ID 而不是文本匹配**

用 ID 是为了**练习多步 Tool Calling**。用户说"把第二个标记为完成"，AI 的执行链路是：

```
Step 1: AI 调用 listTodos() → 拿到 [{id:"1", text:"买牛奶"}, {id:"2", text:"写作业"}]
Step 2: AI 调用 toggleTodo({id: "2"}) → 切换"写作业"的状态
Step 3: AI 生成文本回复 "已将「写作业」标记为完成"
```

这正是 `stopWhen: stepCountIs(5)` 的用武之地。

**决策 3：内存存储而非数据库**

```typescript
const todos: Todo[] = [];
let nextId = 1;
```

这是模块级变量，在 dev server 运行期间保持持久。重启服务器会清空。对于学习项目完全够用，后续可以升级到数据库。

---

## 三、后端代码逐行解析

文件：`src/app/api/chat/route.ts`

### 3.1 Todo 内存存储

```typescript
type Todo = { id: string; text: string; completed: boolean };
const todos: Todo[] = [];
let nextId = 1;
```

- `type Todo`：TypeScript 类型定义，每个待办有 id、文本、完成状态
- `todos`：模块级数组，所有请求共享同一份数据（因为在同一个 Node.js 进程中）
- `nextId`：自增 ID 生成器，用 `let` 因为值会变

> **注意**：这些变量在文件顶部、`POST` 函数外部声明。这意味着它们在模块加载时初始化一次，后续每次 HTTP 请求都复用同一份数据。这就是"内存持久化"的原理。

### 3.2 System Prompt 升级

```typescript
system: `You are a helpful assistant. You can:
1. Manage a todo list (add, toggle, list items)
2. Change the webpage background color
3. Look up weather for any city

When the user asks to toggle/complete/undo a specific todo, first call listTodos to see current items with their IDs, then call toggleTodo with the correct ID.
After performing an action, briefly confirm what you did.`,
```

关键点：**告诉 AI "先查再改"的操作流程**。大模型不会自动知道要先查 ID，需要在 system prompt 中明确引导。这是 prompt engineering 在 tool calling 场景的实际应用。

### 3.3 addTodo Tool

```typescript
addTodo: {
  description: 'Add a new todo item to the list.',
  inputSchema: z.object({
    text: z.string().describe('The todo item text'),
  }),
  execute: async ({ text }) => {
    const todo: Todo = { id: String(nextId++), text, completed: false };
    todos.push(todo);
    return { action: 'added', todo, allTodos: [...todos] };
  },
},
```

逐行拆解：
- `description`：告诉 AI 这个工具是做什么的，AI 根据这个描述决定是否调用
- `inputSchema: z.object({ text: z.string() })`：用 Zod 定义参数结构。AI 会根据 schema 生成正确的 JSON 参数
- `.describe('The todo item text')`：参数级别的描述，帮助 AI 理解该填什么值
- `execute`：服务端自动执行的异步函数，接收 AI 生成的参数
- `String(nextId++)`：先用当前值，再自增。确保每个 todo 有唯一 ID
- `[...todos]`：展开运算符，返回数组的浅拷贝。避免返回引用导致后续修改影响已返回的数据

### 3.4 toggleTodo Tool

```typescript
toggleTodo: {
  description: 'Toggle the completion status of a todo item by its ID.',
  inputSchema: z.object({
    id: z.string().describe('The ID of the todo item to toggle'),
  }),
  execute: async ({ id }) => {
    const todo = todos.find((t) => t.id === id);
    if (!todo) {
      return { error: `Todo with id ${id} not found`, allTodos: [...todos] };
    }
    todo.completed = !todo.completed;
    return { action: 'toggled', todo: { ...todo }, allTodos: [...todos] };
  },
},
```

关键点：
- **错误处理**：如果 ID 不存在，返回 `error` 字段而不是抛异常。AI 能看到这个错误信息，可以告诉用户"没找到"
- `!todo.completed`：布尔值取反，实现完成/未完成切换
- `{ ...todo }`：返回 todo 的浅拷贝。因为 `todo` 是 `todos` 数组中对象的引用，直接返回的话后续修改会影响已返回的数据

### 3.5 listTodos Tool

```typescript
listTodos: {
  description: 'List all current todo items with their IDs and completion status.',
  inputSchema: z.object({}),
  execute: async () => {
    return { allTodos: [...todos] };
  },
},
```

- `z.object({})`：空对象 schema，表示这个 tool 不需要任何参数
- 最简单的 tool——只是返回当前数据。但它在多步调用中扮演关键角色（AI 需要先"看到"列表才能操作）

### 3.6 步数限制升级

```typescript
// 之前
stopWhen: stepCountIs(3),

// 现在
stopWhen: stepCountIs(5),
```

为什么从 3 增加到 5？看一个复杂场景：

```
用户: "帮我加三个待办：买牛奶、写作业、打电话"

Step 1: AI 调用 addTodo({ text: "买牛奶" })
Step 2: AI 调用 addTodo({ text: "写作业" })
Step 3: AI 调用 addTodo({ text: "打电话" })
Step 4: AI 生成文本回复
```

如果 `stepCountIs(3)`，第 4 步会被截断，AI 无法生成最终回复。设为 5 留出了足够余量。

---

## 四、前端代码逐行解析

文件：`src/app/page.tsx`

### 4.1 类型定义

```typescript
type Todo = { id: string; text: string; completed: boolean };
type TodoToolOutput = {
  allTodos: Todo[];
  action?: string;
  todo?: Todo;
  error?: string;
};
```

- `Todo`：与后端同构的类型（前后端共享同一数据结构）
- `TodoToolOutput`：Tool 返回值的类型。用 `?` 标记可选字段，因为不同 tool 返回的字段不同：
  - `addTodo` 返回 `{ action, todo, allTodos }`
  - `toggleTodo` 可能返回 `{ error, allTodos }` 或 `{ action, todo, allTodos }`
  - `listTodos` 只返回 `{ allTodos }`

### 4.2 从消息历史中提取 Todo 状态（核心逻辑）

```typescript
const currentTodos = useMemo(() => {
  let latest: Todo[] = [];
  for (const message of messages) {
    for (const part of message.parts) {
      if (
        (part.type === 'tool-addTodo' ||
          part.type === 'tool-toggleTodo' ||
          part.type === 'tool-listTodos') &&
        'output' in part &&
        part.output
      ) {
        const output = part.output as TodoToolOutput;
        if (output.allTodos) latest = output.allTodos;
      }
    }
  }
  return latest;
}, [messages]);
```

这是整个前端最关键的逻辑，逐步拆解：

**思路**：我们没有用 `useState` 单独维护 todo 状态，而是**从消息历史中"推导"出当前 todo 列表**。因为每次 todo tool 调用都返回了 `allTodos` 完整列表，所以只需要找到**最后一次 todo tool 的输出**就能拿到最新状态。

**执行过程**：

```
messages = [
  { role: "user", parts: [{ type: "text", text: "加个买牛奶" }] },
  { role: "assistant", parts: [
    { type: "tool-addTodo", output: { allTodos: [{id:"1", text:"买牛奶", completed:false}] } },
    { type: "text", text: "已添加" }
  ]},
  { role: "user", parts: [{ type: "text", text: "再加个写作业" }] },
  { role: "assistant", parts: [
    { type: "tool-addTodo", output: { allTodos: [{id:"1",...}, {id:"2", text:"写作业",...}] } },
    { type: "text", text: "已添加" }
  ]},
]

遍历所有 message → 遍历所有 part → 找 tool-addTodo/toggleTodo/listTodos
→ 每找到一个就更新 latest
→ 最终 latest = 最后一次 tool 输出的 allTodos
```

**为什么用 `useMemo` 而不是 `useState` + `useEffect`？**

- `useMemo` 是**派生状态**：当 `messages` 变化时，自动重新计算
- 不需要额外的 state 和副作用，更简洁
- 避免了 `useState` + `useEffect` 可能带来的"多余渲染"问题

**`part.type` 的命名规则**：

AI SDK v6 自动将 tool 名称映射为 `tool-{toolName}` 格式的 part type：
- `addTodo` → `part.type === 'tool-addTodo'`
- `toggleTodo` → `part.type === 'tool-toggleTodo'`
- `listTodos` → `part.type === 'tool-listTodos'`

**`'output' in part` 的判断**：

Tool invocation part 有多种状态：
- `input-available`：AI 决定了要调用，参数已就绪（还没执行）
- `output-available`：execute 已完成，结果已返回

只有 `output-available` 状态的 part 才有 `output` 属性，所以先用 `'output' in part` 做类型收窄。

### 4.3 Todo 面板 UI

```jsx
{currentTodos.length > 0 && (
  <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
    {/* 头部：标题 + 完成进度 */}
    <div className="px-4 py-3 bg-gradient-to-r from-violet-50 to-purple-50 border-b border-gray-100 flex items-center justify-between">
      <span className="text-sm font-semibold text-purple-800">
        📝 待办清单
      </span>
      <span className="text-xs text-purple-500">
        {currentTodos.filter((t) => t.completed).length}/
        {currentTodos.length} 已完成
      </span>
    </div>

    {/* 列表 */}
    <ul className="divide-y divide-gray-50">
      {currentTodos.map((todo) => (
        <li key={todo.id} className="px-4 py-2.5 flex items-center gap-3">
          <span className={todo.completed ? 'opacity-60' : ''}>
            {todo.completed ? '✅' : '⬜'}
          </span>
          <span className={`flex-1 text-sm ${
            todo.completed ? 'line-through text-gray-400' : 'text-gray-700'
          }`}>
            {todo.text}
          </span>
          <span className="text-xs text-gray-300">#{todo.id}</span>
        </li>
      ))}
    </ul>
  </div>
)}
```

UI 设计要点：
- **条件渲染**：`currentTodos.length > 0` 只在有 todo 时显示面板
- **完成进度**：`filter(t => t.completed).length` 实时计算已完成数量
- **视觉区分**：已完成项用 `line-through`（删除线）+ `text-gray-400`（灰色文字）+ `opacity-60`（半透明图标）
- **显示 ID**：右侧的 `#{todo.id}` 让用户能看到每个 todo 的 ID，方便理解 AI 的操作逻辑

### 4.4 行内 Tool 调用渲染

以 `addTodo` 为例（其他两个结构相同）：

```jsx
if (part.type === 'tool-addTodo') {
  const output = 'output' in part ? (part.output as TodoToolOutput) : null;
  return output ? (
    // ✅ 执行完成：显示结果
    <span className="inline-flex items-center gap-1.5 bg-violet-50 text-violet-700 text-xs px-2.5 py-1 rounded-lg">
      ✅ 已添加: {output.todo?.text}
    </span>
  ) : (
    // ⏳ 执行中：显示加载态
    <span className="inline-flex items-center gap-1.5 text-xs text-violet-500 bg-violet-50 px-2.5 py-1 rounded-lg animate-pulse">
      正在添加待办...
    </span>
  );
}
```

渲染逻辑：
- **有 output → 执行完成**：显示紫色标签 + 结果文本
- **无 output → 执行中**：显示 `animate-pulse` 脉冲动画的加载标签
- 三个 todo tool 用统一的紫色调（`violet`），与天气的蓝色（`blue`）和背景色的绿色（`green`）区分

---

## 五、完整数据流：一次 "把买牛奶标记为完成" 的旅程

```
用户输入: "把买牛奶标记为完成"
    │
    ▼
┌─ 前端 sendMessage() ──────────────────────────────────────┐
│  POST /api/chat  { messages: [...历史消息, 新消息] }       │
└───────────────────────────────┬────────────────────────────┘
                                │
                                ▼
┌─ 后端 Step 1 ─────────────────────────────────────────────┐
│  AI 分析: "需要知道买牛奶的 ID，先查一下列表"               │
│  AI 决定: 调用 listTodos()                                 │
│  execute 返回: { allTodos: [{id:"1", text:"买牛奶",...}] } │
│  AI 看到结果，继续思考...                                   │
└───────────────────────────────┬────────────────────────────┘
                                │
                                ▼
┌─ 后端 Step 2 ─────────────────────────────────────────────┐
│  AI 分析: "买牛奶的 ID 是 1"                               │
│  AI 决定: 调用 toggleTodo({ id: "1" })                     │
│  execute 返回: { action:"toggled", todo:{...}, allTodos }  │
│  AI 看到结果，准备回复...                                   │
└───────────────────────────────┬────────────────────────────┘
                                │
                                ▼
┌─ 后端 Step 3 ─────────────────────────────────────────────┐
│  AI 生成文本: "已将「买牛奶」标记为完成 ✅"                 │
│  streamText 结束，返回流式响应                               │
└───────────────────────────────┬────────────────────────────┘
                                │
                                ▼
┌─ 前端接收流式响应 ────────────────────────────────────────┐
│  messages 更新，包含:                                      │
│  - tool-listTodos part (output: { allTodos: [...] })      │
│  - tool-toggleTodo part (output: { allTodos: [...] })     │
│  - text part ("已将「买牛奶」标记为完成 ✅")               │
│                                                            │
│  useMemo 触发:                                             │
│  - 遍历 parts，找到最后一个 tool output                    │
│  - currentTodos 更新为最新的 allTodos                      │
│                                                            │
│  UI 更新:                                                  │
│  - Todo 面板: 买牛奶显示删除线 + ✅                        │
│  - 聊天气泡: 📋 已查询待办列表 → ✅ 已切换: 买牛奶        │
└────────────────────────────────────────────────────────────┘
```

---

## 六、与之前 Tool 的对比

| 维度 | changeBackgroundColor | getWeather | Todo Tools |
|------|----------------------|------------|------------|
| 执行位置 | 客户端 | 服务端 | 服务端 |
| 是否有 execute | 否 | 是 | 是 |
| 参数复杂度 | 1 个字符串 | 1 个字符串 | 0~1 个字符串 |
| AI 是否需要看结果 | 不需要 | 需要（但单步） | 需要（多步串联） |
| 多步调用 | 不涉及 | 不涉及 | **核心场景** |
| 前端状态管理 | 直接操作 DOM | 只渲染输出 | 从消息推导状态 |

---

## 七、这次实现学到了什么

### 7.1 多步 Tool Calling

AI 不是一次调一个 tool 就结束，而是可以 **调用 tool → 看结果 → 再调用 tool → 再看结果 → 生成回复**。`stopWhen: stepCountIs(n)` 控制最多允许几步。

### 7.2 System Prompt 引导 Tool 使用策略

大模型不会自动知道"先查再改"的操作流程，需要在 system prompt 里明确写出来。这是 **prompt engineering 在 tool calling 场景中的具体应用**。

### 7.3 前端"派生状态"模式

不是所有状态都需要 `useState`。当状态可以从已有数据（如 messages）中推导出来时，用 `useMemo` 创建**派生状态**更优雅：
- 单一数据源（messages）
- 无需手动同步
- 自动响应变化

### 7.4 Tool 返回值设计

每个 tool 返回 `allTodos` 完整列表，是一个刻意的设计：
- **对 AI**：让 AI 在多步调用中始终看到最新全貌
- **对前端**：只需"取最后一个 output"就能拿到完整状态，无需增量合并

### 7.5 统一的 Tool 渲染模式

三个 todo tool 的前端渲染结构完全一致：

```
有 output？
  ├─ 是 → 显示结果标签（紫色）
  └─ 否 → 显示加载态（animate-pulse）
```

这种模式可以复用到任何新增的 tool 上。
