import { createOpenAI } from '@ai-sdk/openai';
import {
  convertToModelMessages,
  streamText,
  stepCountIs,
  type UIMessage,
} from 'ai';
import { z } from 'zod';

const dashscope = createOpenAI({
  baseURL: process.env.OPENAI_BASE_URL,
  apiKey: process.env.OPENAI_API_KEY,
});

// ---- 内存中的 Todo 存储（开发环境下在 dev server 运行期间持久化）----
type Todo = { id: string; text: string; completed: boolean };
const todos: Todo[] = [];
let nextId = 1;

export async function POST(req: Request) {
  const { messages }: { messages: UIMessage[] } = await req.json();

  const result = streamText({
    model: dashscope.chat('deepseek-chat'),
    system: `You are a helpful assistant. You can:
1. Manage a todo list (add, toggle, list items)
2. Change the webpage background color
3. Look up weather for any city

When the user asks to toggle/complete/undo a specific todo, first call listTodos to see current items with their IDs, then call toggleTodo with the correct ID.
After performing an action, briefly confirm what you did.`,
    messages: await convertToModelMessages(messages),
    tools: {
      // ---- 客户端 Tool：没有 execute，前端负责执行 ----
      changeBackgroundColor: {
        description:
          'Change the background color of the webpage. Use this when the user asks to change, set, or modify the background color.',
        inputSchema: z.object({
          color: z
            .string()
            .describe('CSS color value, e.g. #ff0000, red, rgb(255,0,0)'),
        }),
      },

      // ---- 服务端 Tool：有 execute，服务端自动执行 ----
      // 使用 Open-Meteo API（免费、无需 API Key）获取真实天气
      getWeather: {
        description:
          'Get current weather information for a city. Use this when the user asks about weather.',
        inputSchema: z.object({
          city: z.string().describe('City name, e.g. 北京, 上海, New York'),
        }),
        execute: async ({ city }) => {
          // ---- 原模拟数据（保留作回顾）----
          // const mockData: Record<
          //   string,
          //   { temperature: number; condition: string; humidity: number; wind: string }
          // > = {
          //   '北京': { temperature: 18, condition: '晴', humidity: 35, wind: '北风 3级' },
          //   '上海': { temperature: 22, condition: '多云', humidity: 65, wind: '东风 2级' },
          //   '深圳': { temperature: 28, condition: '阵雨', humidity: 80, wind: '南风 2级' },
          //   '广州': { temperature: 26, condition: '多云', humidity: 72, wind: '南风 2级' },
          //   '杭州': { temperature: 20, condition: '阴', humidity: 58, wind: '东北风 1级' },
          // };
          // const weather = mockData[city] ?? {
          //   temperature: Math.round(15 + Math.random() * 20),
          //   condition: ['晴', '多云', '阴', '小雨'][Math.floor(Math.random() * 4)],
          //   humidity: Math.round(30 + Math.random() * 50),
          //   wind: '微风',
          // };
          // return { city, ...weather };

          // ---- 真实 API 实现 ----
          try {
            // Step 1: 地理编码 — 将城市名转为经纬度（Open-Meteo Geocoding API）
            const geoRes = await fetch(
              `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh`
            );
            const geoData = await geoRes.json();

            if (!geoData.results?.length) {
              return { city, temperature: 0, condition: '未知城市', humidity: 0, wind: '未知' };
            }

            const { latitude, longitude, name } = geoData.results[0];

            // Step 2: 获取实时天气（Open-Meteo Forecast API）
            const weatherRes = await fetch(
              `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
              `&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,weather_code`
            );
            const weatherData = await weatherRes.json();
            const current = weatherData.current;

            // WMO 天气代码 → 中文描述
            const weatherCodeMap: Record<number, string> = {
              0: '晴', 1: '大部晴朗', 2: '多云', 3: '阴',
              45: '雾', 48: '雾凇',
              51: '小毛毛雨', 53: '毛毛雨', 55: '大毛毛雨',
              61: '小雨', 63: '中雨', 65: '大雨',
              71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
              80: '小阵雨', 81: '阵雨', 82: '大阵雨',
              85: '小阵雪', 86: '大阵雪',
              95: '雷暴', 96: '雷暴伴冰雹', 99: '强雷暴伴冰雹',
            };

            // 风向角度 → 中文方位
            const deg = current.wind_direction_10m;
            const directions = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'];
            const windDir = directions[Math.round(deg / 45) % 8];

            // 风速(km/h) → 简化风力等级
            const speed = current.wind_speed_10m;
            const windLevel = speed < 6 ? '1级'
              : speed < 12 ? '2级'
              : speed < 20 ? '3级'
              : speed < 29 ? '4级'
              : '5级以上';

            return {
              city: name || city,
              temperature: Math.round(current.temperature_2m),
              condition: weatherCodeMap[current.weather_code] ?? '未知',
              humidity: current.relative_humidity_2m,
              wind: `${windDir} ${windLevel}`,
            };
          } catch {
            return { city, temperature: 0, condition: '查询失败', humidity: 0, wind: '未知' };
          }
        },
      },

      // ---- Todo Tools：服务端执行，AI 可多步调用 ----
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

      listTodos: {
        description:
          'List all current todo items with their IDs and completion status.',
        inputSchema: z.object({}),
        execute: async () => {
          return { allTodos: [...todos] };
        },
      },
    },

    // 增加到 5 步，给 AI 足够空间执行多步操作（如 listTodos → toggleTodo → 回复）
    stopWhen: stepCountIs(5),
  });

  return result.toUIMessageStreamResponse();
}