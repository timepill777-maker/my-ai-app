# Next.js 与 React 的关系

## 核心概念

**Next.js 不是一个新语言**，它是一个基于 React 的**框架**。你写的代码确实就是 React（JSX/TSX）。

打个比方：

- **React** = 发动机
- **Next.js** = 整辆车（包含发动机 + 路由 + 服务端 + 构建工具等）

---

## Next.js 在项目里帮你做了什么

### 1. 文件路由系统 — 不用自己配 React Router

```
src/app/page.tsx          → 自动变成 http://localhost:3000/
src/app/api/chat/route.ts → 自动变成 http://localhost:3000/api/chat
```

放在 `app/` 目录下，Next.js 自动帮你映射成 URL，不用写任何路由配置。

### 2. 前后端一体 — 同一个项目里写 API

`src/app/api/chat/route.ts` 其实是一个**服务端接口**：

```typescript
export async function POST(req: Request) {
  const { messages } = await req.json();
  const result = streamText({
    model: dashscope.chat('deepseek-chat'),
    system: 'You are a helpful assistant.',
    messages: await convertToModelMessages(messages),
  });
  return result.toUIMessageStreamResponse();
}
```

这个文件跑在**服务器端**（Node.js 环境），能安全地使用 API Key、访问数据库等。如果用纯 React，你还得单独搭一个 Express/Koa 后端。

### 3. `'use client'` 标记 — 区分前后端代码

```typescript
'use client'; // page.tsx 顶部这行
```

告诉 Next.js "这个组件要在浏览器里运行"（可以用 `useState`、事件监听等）。没有这行的组件默认在服务端渲染。

---

## 简单总结

| 你写的 | 本质是什么 | Next.js 帮你做的 |
|--------|-----------|-----------------|
| `page.tsx` | React 组件 | 自动变成页面路由 |
| `route.ts` | Node.js 服务端代码 | 自动变成 API 接口 |
| `'use client'` | React 客户端组件 | 区分前后端边界 |

**你看代码觉得"就是 JS/React"是对的** — 因为 Next.js 的设计理念就是让你专注写 React 代码，框架帮你处理路由、构建、服务端这些脏活。

对 AI 应用开发来说，Next.js 最大的好处就是：**前后端写在一个项目里，API Key 放在服务端安全调用，不用单独搭后端**。这也是为什么 AI SDK 官方推荐用 Next.js。
