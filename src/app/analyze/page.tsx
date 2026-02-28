'use client';

import { experimental_useObject as useObject } from '@ai-sdk/react';
import { z } from 'zod';
import { useState } from 'react';
import Link from 'next/link';

const analysisSchema = z.object({
  summary: z.string(),
  sentiment: z.object({
    label: z.enum(['positive', 'negative', 'neutral', 'mixed']),
    score: z.number(),
    explanation: z.string(),
  }),
  keywords: z.array(z.string()),
  topics: z.array(z.string()),
  stats: z.object({
    characterCount: z.number(),
    wordCount: z.number(),
    sentenceCount: z.number(),
  }),
  language: z.string(),
});

const sentimentConfig = {
  positive: { emoji: '😊', label: '积极', color: 'text-green-600', bg: 'bg-green-50', border: 'border-green-200', bar: 'bg-green-500' },
  negative: { emoji: '😟', label: '消极', color: 'text-red-600', bg: 'bg-red-50', border: 'border-red-200', bar: 'bg-red-500' },
  neutral:  { emoji: '😐', label: '中性', color: 'text-gray-600', bg: 'bg-gray-50', border: 'border-gray-200', bar: 'bg-gray-500' },
  mixed:    { emoji: '🤔', label: '混合', color: 'text-amber-600', bg: 'bg-amber-50', border: 'border-amber-200', bar: 'bg-amber-500' },
} as const;

const sampleTexts = [
  {
    label: '产品评价',
    text: '这款耳机的音质让我非常惊喜，低音浑厚有力，高音清澈透亮。佩戴也很舒适，长时间使用耳朵也不会疼。降噪效果也很出色，在嘈杂的地铁里也能享受纯净的音乐。唯一的小遗憾是充电口不是 Type-C，希望下一代能改进。总的来说，性价比非常高，强烈推荐！',
  },
  {
    label: '新闻报道',
    text: '近日，我国科学家在量子计算领域取得重大突破。研究团队成功研制出新一代超导量子处理器，将量子比特数提升至 500 以上，错误率降低了一个数量级。这一成果发表在《自然》杂志上，标志着我国在量子计算领域进入国际第一梯队。专家表示，该技术有望在未来五年内应用于药物研发、材料科学和密码学等领域。',
  },
  {
    label: 'English',
    text: 'The rise of artificial intelligence has transformed how we work, communicate, and solve problems. While AI offers tremendous potential for improving healthcare, education, and scientific research, it also raises important questions about privacy, job displacement, and ethical decision-making. Finding the right balance between innovation and responsibility will be one of the defining challenges of our generation.',
  },
];

export default function AnalyzePage() {
  const [input, setInput] = useState('');

  const { submit, object, isLoading, error, stop } = useObject({
    api: '/api/analyze',
    schema: analysisSchema,
  });

  const handleSubmit = () => {
    if (!input.trim() || isLoading) return;
    submit({ text: input });
  };

  const sentiment = object?.sentiment?.label
    ? sentimentConfig[object.sentiment.label]
    : null;

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-white">
      <header className="sticky top-0 z-10 bg-white/80 backdrop-blur-sm border-b border-gray-100 px-4 py-4">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold text-gray-800">文本分析器</h1>
            <p className="text-xs text-gray-400 mt-0.5">Structured Output — AI 返回结构化 JSON</p>
          </div>
          <Link
            href="/"
            className="text-sm text-blue-500 hover:text-blue-600 transition-colors"
          >
            ← 返回聊天
          </Link>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-8 space-y-6">
        {/* 输入区 */}
        <div className="space-y-3">
          <textarea
            className="w-full h-40 px-4 py-3 border border-gray-200 rounded-xl text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 transition-all resize-none disabled:bg-gray-50 disabled:text-gray-400"
            placeholder="在这里输入或粘贴你想分析的文本..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={isLoading}
          />

          <div className="flex items-center justify-between">
            <div className="flex gap-2 flex-wrap">
              <span className="text-xs text-gray-400 leading-7">示例：</span>
              {sampleTexts.map((sample) => (
                <button
                  key={sample.label}
                  onClick={() => setInput(sample.text)}
                  disabled={isLoading}
                  className="text-xs px-2.5 py-1 rounded-lg border border-gray-200 text-gray-500 hover:border-blue-300 hover:text-blue-500 transition-colors disabled:opacity-40"
                >
                  {sample.label}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              {isLoading && (
                <button
                  onClick={stop}
                  className="px-4 py-2 text-sm text-red-500 border border-red-200 rounded-xl hover:bg-red-50 transition-colors"
                >
                  停止
                </button>
              )}
              <button
                onClick={handleSubmit}
                disabled={isLoading || !input.trim()}
                className="px-6 py-2 bg-blue-500 text-white text-sm font-medium rounded-xl hover:bg-blue-600 disabled:bg-gray-200 disabled:text-gray-400 transition-colors"
              >
                {isLoading ? '分析中...' : '开始分析'}
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-600">
            分析失败：{error.message}
          </div>
        )}

        {/* 结果区 — 只要有部分结果就开始显示 */}
        {object && (
          <div className="space-y-4">
            {/* 摘要卡片 */}
            {object.summary && (
              <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
                <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
                  摘要
                </h2>
                <p className="text-sm text-gray-700 leading-relaxed">
                  {object.summary}
                </p>
              </div>
            )}

            {/* 情感分析卡片 */}
            {sentiment && (
              <div className={`rounded-2xl border shadow-sm p-5 ${sentiment.bg} ${sentiment.border}`}>
                <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                  情感分析
                </h2>
                <div className="flex items-center gap-3 mb-3">
                  <span className="text-3xl">{sentiment.emoji}</span>
                  <div>
                    <span className={`text-lg font-bold ${sentiment.color}`}>
                      {sentiment.label}
                    </span>
                    {object.sentiment?.score != null && (
                      <span className="text-sm text-gray-400 ml-2">
                        置信度 {Math.round(object.sentiment.score * 100)}%
                      </span>
                    )}
                  </div>
                </div>
                {object.sentiment?.score != null && (
                  <div className="w-full bg-white/60 rounded-full h-2 mb-3">
                    <div
                      className={`h-2 rounded-full transition-all duration-500 ${sentiment.bar}`}
                      style={{ width: `${object.sentiment.score * 100}%` }}
                    />
                  </div>
                )}
                {object.sentiment?.explanation && (
                  <p className="text-sm text-gray-600">{object.sentiment.explanation}</p>
                )}
              </div>
            )}

            {/* 关键词 + 主题 — 两列布局 */}
            {(object.keywords?.length || object.topics?.length) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* 关键词 */}
                {object.keywords && object.keywords.length > 0 && (
                  <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
                    <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                      关键词
                    </h2>
                    <div className="flex flex-wrap gap-2">
                      {object.keywords.map((kw, i) =>
                        kw ? (
                          <span
                            key={i}
                            className="px-3 py-1 bg-blue-50 text-blue-600 text-sm rounded-lg border border-blue-100"
                          >
                            {kw}
                          </span>
                        ) : null
                      )}
                    </div>
                  </div>
                )}

                {/* 主题 */}
                {object.topics && object.topics.length > 0 && (
                  <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
                    <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                      主题
                    </h2>
                    <div className="space-y-2">
                      {object.topics.map((topic, i) =>
                        topic ? (
                          <div
                            key={i}
                            className="flex items-center gap-2 text-sm text-gray-700"
                          >
                            <span className="w-1.5 h-1.5 bg-purple-400 rounded-full shrink-0" />
                            {topic}
                          </div>
                        ) : null
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 统计信息 + 语言 */}
            {(object.stats || object.language) && (
              <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
                <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                  文本统计
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  {object.language && (
                    <div className="text-center">
                      <div className="text-2xl font-bold text-gray-700">🌐</div>
                      <div className="text-sm text-gray-500 mt-1">{object.language}</div>
                    </div>
                  )}
                  {object.stats?.characterCount != null && (
                    <div className="text-center">
                      <div className="text-2xl font-bold text-gray-700">
                        {object.stats.characterCount}
                      </div>
                      <div className="text-xs text-gray-400 mt-1">字符数</div>
                    </div>
                  )}
                  {object.stats?.wordCount != null && (
                    <div className="text-center">
                      <div className="text-2xl font-bold text-gray-700">
                        {object.stats.wordCount}
                      </div>
                      <div className="text-xs text-gray-400 mt-1">词数</div>
                    </div>
                  )}
                  {object.stats?.sentenceCount != null && (
                    <div className="text-center">
                      <div className="text-2xl font-bold text-gray-700">
                        {object.stats.sentenceCount}
                      </div>
                      <div className="text-xs text-gray-400 mt-1">句子数</div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
