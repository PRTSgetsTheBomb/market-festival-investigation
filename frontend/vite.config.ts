import { realpathSync } from 'node:fs'
import { defineConfig, searchForWorkspaceRoot } from 'vite'
import react from '@vitejs/plugin-react'

// 本项目常用目录联接（junction）打开，如 Desktop\dsh -> G:\dsh。
// Vite 会把模块 id 解析成真实路径（G:\...），但默认 fs.allow 只含联接路径（C:\...），
// 导致所有模块加载被拒、退化成原样返回 .tsx 源码。这里把真实路径也加入白名单。
const projectRoot = process.cwd()
const realRoot = realpathSync.native(projectRoot)

export default defineConfig({
  plugins: [react()],
  server: {
    fs: {
      allow: [searchForWorkspaceRoot(projectRoot), realRoot],
    },
    port: 5173,
    // 本项目经 junction（Desktop\dsh -> G:\dsh）打开，Windows 的目录变更通知
    // 在这种路径上不可靠：文件明明改了，chokidar 收不到事件，HMR 全灭。
    // 改用轮询扫描，顺带避开外部编辑器原子写入临时文件触发的 EBUSY 崩溃。
    watch: {
      usePolling: true,
      interval: 500,
      ignored: ['**/node_modules/**', '**/.git/**', '**/*.tmpdir/**', '**/*.tmp'],
    },
    proxy: {
      '/api': {
        // 默认打到 3000；同时跑第二份副本（比如 worktree 里改代码、
        // Desktop 那份还占着 3000）时用 API_TARGET 指过去
        target: process.env.API_TARGET ?? 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
})