import RetailBoard from './components/RetailBoard'
import LegacyAnalysis from './components/LegacyAnalysis'
import './styles/App.css'

/**
 * 旧的分析区（筛选条 + 四张图 + Restock）整体搬进了 components/LegacyAnalysis。
 *
 * 以前它只是被这个开关关掉「渲染」，但 5 个 useApiData 是 App 的顶层 hook，
 * 照样会执行 —— 首屏白跑 5 个请求，其中 comparison / top-products 还与
 * RetailBoard 内部的请求完全重复。现在只有把这里改成 true 才会挂载、才会取数，
 * 想临时对照旧版面时改一个字即可，不用去翻 git 历史。
 */
const SHOW_LEGACY = false

export default function App() {
  return (
    <main className='app'>
      <h1 className='title'>Holiday Sales Inspect</h1>
      <p className='description'>
        snapshot: 2022-12-01 - 2026-10-22 · index 1.00 = a normal day of that weekday
      </p>

      <RetailBoard />

      {SHOW_LEGACY && <LegacyAnalysis />}
    </main>
  )
}
