import './style.css'

const app = document.querySelector<HTMLDivElement>('#app')
if (!app) {
  throw new Error('找不到 #app 容器')
}

app.innerHTML = `
  <main class="landing">
    <div class="landing-glow" aria-hidden="true"></div>
    <section class="landing-card">
      <p class="eyebrow">Who is Undercover</p>
      <h1>谁是卧底</h1>
      <p class="lede">每人一台手机，各自查看词语、各自投票——不需要知道两个词的主持人。</p>
      <p class="badge">第 0 步 · 仓库初始化</p>
      <p class="note">规则与联机架构已经确定，接下来从规则内核与扩展接口开始实现。</p>
    </section>
  </main>
`
