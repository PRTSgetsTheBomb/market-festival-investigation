import styles from './page.module.css'

// 硬编码的 API 测试链接列表
const endpoints = [
    ['/api/yoy?holiday=Easter', 'year-over-year daily curve'],
    ['/api/trend?holiday=Easter&biz_group=Fresh%20%26%20Frozen', 'daily series inside the window'],
    ['/api/comparison?holiday=Zhongqiu', 'index per category'],
    ['/api/top-products?holiday=Zhongqiu&yr=2024&limit=20', 'top moving products'],
]

// 首页组件
export default function Home() {
    return (
        <main className={styles.catalog}>
            <header><p className={styles.kicker}>Retail intelligence / Developer tools</p>
                <h1>Market Analysis API</h1>
                <p>Explore the holiday sales data with these read-only sample requests.</p>
            </header>
            <p className={styles.snapshot}>Sales snapshot <strong>01 Dec 2022 – 22 Oct 2026</strong> <code>prod_20261023</code></p>
            <h2>Sample requests</h2>
            <ul>
                {endpoints.map(([url, label]) => (
                    <li key={url}><a href={url}><span className={styles.method}>GET</span>
                        <span className={styles.request}><strong>{label}</strong><code>{url}</code></span>
                        <span aria-hidden="true">→</span>
                    </a></li>
                ))}
            </ul>
        </main>
    )
}