// 告诉 Next.js "这个组件要在浏览器里运行"（可以用 useState、事件监听等）。没有这行的组件默认在服务端渲染
'use client';

import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { useState, useMemo, useRef, useEffect } from 'react';
import Link from 'next/link';

type Todo = { id: string; text: string; completed: boolean };
type TodoToolOutput = {
  allTodos: Todo[];
  action?: string;
  todo?: Todo;
  error?: string;
};

export default function Chat() {
  const transport = useMemo(() => new DefaultChatTransport({ api: '/api/chat' }), []);
  const { messages, sendMessage, status, addToolOutput } = useChat({
    transport,
    sendAutomaticallyWhen: ({ messages }) => {
      const lastMsg = messages.at(-1);
      if (!lastMsg || lastMsg.role !== 'assistant') return false;
      const lastPart = lastMsg.parts.at(-1);
      return lastPart != null && 'state' in lastPart && lastPart.state === 'output-available';
    },
  });
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const executedToolCalls = useRef(new Set<string>());

  // 从消息历史中提取最新的 Todo 列表状态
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

  const isLoading = status === 'submitted' || status === 'streaming';

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, status]);

  useEffect(() => {
    for (const message of messages) {
      console.log(message);
      for (const part of message.parts) {
        if (
          part.type === 'tool-changeBackgroundColor' &&
          part.state === 'input-available'
        ) {
          if (executedToolCalls.current.has(part.toolCallId)) continue;
          executedToolCalls.current.add(part.toolCallId);

          const { color } = part.input as { color: string };
          //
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

  return (
    <div className="flex flex-col w-full max-w-2xl mx-auto min-h-screen">
      <header className="sticky top-0 z-10 bg-white/80 backdrop-blur-sm border-b border-gray-100 px-4 py-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold text-gray-800">我的第一个 AI Agent</h1>
            <p className="text-xs text-gray-400 mt-0.5">
              状态: {status === 'ready' ? '就绪' : status === 'submitted' ? '请求已发送' : status === 'streaming' ? '回复中' : '出错了'}
            </p>
          </div>
          <Link
            href="/analyze"
            className="text-sm text-blue-500 hover:text-blue-600 transition-colors"
          >
            文本分析器 →
          </Link>
        </div>
      </header>

      <div className="flex-1 px-4 py-6 pb-40 space-y-4">
        {messages.length === 0 && currentTodos.length === 0 && (
          <p className="text-center text-gray-400 mt-20">发送一条消息开始对话吧</p>
        )}

        {currentTodos.length > 0 && (
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="px-4 py-3 bg-gradient-to-r from-violet-50 to-purple-50 border-b border-gray-100 flex items-center justify-between">
              <span className="text-sm font-semibold text-purple-800">
                📝 待办清单
              </span>
              <span className="text-xs text-purple-500">
                {currentTodos.filter((t) => t.completed).length}/
                {currentTodos.length} 已完成
              </span>
            </div>
            <ul className="divide-y divide-gray-50">
              {currentTodos.map((todo) => (
                <li
                  key={todo.id}
                  className="px-4 py-2.5 flex items-center gap-3"
                >
                  <span className={todo.completed ? 'opacity-60' : ''}>
                    {todo.completed ? '✅' : '⬜'}
                  </span>
                  <span
                    className={`flex-1 text-sm ${
                      todo.completed
                        ? 'line-through text-gray-400'
                        : 'text-gray-700'
                    }`}
                  >
                    {todo.text}
                  </span>
                  <span className="text-xs text-gray-300">#{todo.id}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[80%] rounded-2xl px-4 py-2.5 whitespace-pre-wrap text-sm leading-relaxed ${
                m.role === 'user'
                  ? 'bg-blue-500 text-white rounded-br-md'
                  : 'bg-gray-100 text-gray-800 rounded-bl-md'
              }`}
            >
              {m.parts.map((part, i) => {
                if (part.type === 'text') {
                  return <span key={i}>{part.text}</span>;
                }

                if (part.type === 'tool-changeBackgroundColor') {
                  const input = part.input as { color: string } | undefined;
                  const color = input?.color;
                  return (
                    <span
                      key={i}
                      className="inline-flex items-center gap-2 bg-green-50 text-green-700 text-xs px-2.5 py-1 rounded-lg"
                    >
                      <span
                        className="w-3 h-3 rounded-full border border-green-300"
                        style={{ backgroundColor: color }}
                      />
                      背景色已改为 {color}
                    </span>
                  );
                }

                if (part.type === 'tool-getWeather') {
                  type WeatherResult = {
                    city: string;
                    temperature: number;
                    condition: string;
                    humidity: number;
                    wind: string;
                  };
                  const output = 'output' in part
                    ? (part.output as WeatherResult)
                    : null;

                  if (!output) {
                    return (
                      <span
                        key={i}
                        className="inline-flex items-center gap-1.5 text-xs text-blue-500 bg-blue-50 px-2.5 py-1 rounded-lg"
                      >
                        <span className="animate-spin inline-block">⏳</span>
                        正在查询天气...
                      </span>
                    );
                  }

                  const conditionIcon: Record<string, string> = {
                    '晴': '☀️', '多云': '⛅', '阴': '☁️',
                    '小雨': '🌦️', '阵雨': '🌧️',
                  };
                  return (
                    <div
                      key={i}
                      className="bg-gradient-to-br from-blue-50 to-sky-50 rounded-xl p-3 my-1 border border-blue-100"
                    >
                      <div className="text-xs font-medium text-blue-600">
                        📍 {output.city}
                      </div>
                      <div className="flex items-baseline gap-2 mt-1">
                        <span className="text-2xl font-bold text-blue-700">
                          {output.temperature}°C
                        </span>
                        <span className="text-sm text-blue-500">
                          {conditionIcon[output.condition] ?? '🌤️'} {output.condition}
                        </span>
                      </div>
                      <div className="text-xs text-blue-400 mt-1.5">
                        💧 湿度 {output.humidity}% · 🌬️ {output.wind}
                      </div>
                    </div>
                  );
                }

                if (part.type === 'tool-addTodo') {
                  const output = 'output' in part ? (part.output as TodoToolOutput) : null;
                  return output ? (
                    <span
                      key={i}
                      className="inline-flex items-center gap-1.5 bg-violet-50 text-violet-700 text-xs px-2.5 py-1 rounded-lg"
                    >
                      ✅ 已添加: {output.todo?.text}
                    </span>
                  ) : (
                    <span
                      key={i}
                      className="inline-flex items-center gap-1.5 text-xs text-violet-500 bg-violet-50 px-2.5 py-1 rounded-lg animate-pulse"
                    >
                      正在添加待办...
                    </span>
                  );
                }

                if (part.type === 'tool-toggleTodo') {
                  const output = 'output' in part ? (part.output as TodoToolOutput) : null;
                  return output ? (
                    <span
                      key={i}
                      className="inline-flex items-center gap-1.5 bg-violet-50 text-violet-700 text-xs px-2.5 py-1 rounded-lg"
                    >
                      {output.error
                        ? `❌ ${output.error}`
                        : `${output.todo?.completed ? '✅' : '⬜'} 已切换: ${output.todo?.text}`}
                    </span>
                  ) : (
                    <span
                      key={i}
                      className="inline-flex items-center gap-1.5 text-xs text-violet-500 bg-violet-50 px-2.5 py-1 rounded-lg animate-pulse"
                    >
                      正在更新待办...
                    </span>
                  );
                }

                if (part.type === 'tool-listTodos') {
                  const output = 'output' in part ? (part.output as TodoToolOutput) : null;
                  return output ? (
                    <span
                      key={i}
                      className="inline-flex items-center gap-1.5 bg-violet-50 text-violet-700 text-xs px-2.5 py-1 rounded-lg"
                    >
                      📋 已查询待办列表 ({output.allTodos?.length ?? 0} 项)
                    </span>
                  ) : (
                    <span
                      key={i}
                      className="inline-flex items-center gap-1.5 text-xs text-violet-500 bg-violet-50 px-2.5 py-1 rounded-lg animate-pulse"
                    >
                      正在查询待办...
                    </span>
                  );
                }

                return null;
              })}
            </div>
          </div>
        ))}

        {isLoading && (
          <div className="flex justify-start">
            <div className="bg-gray-100 rounded-2xl rounded-bl-md px-4 py-3">
              <div className="flex items-center gap-1.5">
                <span className="text-sm text-gray-500">AI 正在思考</span>
                <span className="flex gap-1">
                  <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce [animation-delay:0ms]" />
                  <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce [animation-delay:150ms]" />
                  <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce [animation-delay:300ms]" />
                </span>
              </div>
            </div>
          </div>
        )}

        {status === 'error' && (
          <div className="flex justify-center">
            <span className="text-sm text-red-500 bg-red-50 px-3 py-1.5 rounded-lg">
              出错了，请重试
            </span>
          </div>
        )}

        <div ref={scrollRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim() && !isLoading) {
            sendMessage({ text: input });
            setInput('');
          }
        }}
        className="fixed bottom-0 left-0 right-0 bg-white/80 backdrop-blur-sm border-t border-gray-100 p-4"
      >
        <div className="max-w-2xl mx-auto flex gap-2">
          <input
            className="flex-1 px-4 py-2.5 border border-gray-200 rounded-xl text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 transition-all disabled:bg-gray-50 disabled:text-gray-400"
            value={input}
            placeholder={isLoading ? 'AI 正在回复中...' : '随便问点什么...'}
            onChange={(e) => setInput(e.target.value)}
            disabled={isLoading}
          />
          <button
            type="submit"
            disabled={isLoading || !input.trim()}
            className="px-4 py-2.5 bg-blue-500 text-white text-sm font-medium rounded-xl hover:bg-blue-600 disabled:bg-gray-200 disabled:text-gray-400 transition-colors"
          >
            发送
          </button>
        </div>
      </form>
    </div>
  );
}