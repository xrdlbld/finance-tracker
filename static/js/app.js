// ===== 记账本前端逻辑 =====

// 全局状态
let categories = { expense: [], income: [] };
let expenseChart = null;
let trendChart = null;
let currentPage = 1;
let hasMore = true;

// ===== 初始化 =====
document.addEventListener('DOMContentLoaded', () => {
    // 设置今天日期
    document.getElementById('date').value = new Date().toISOString().split('T')[0];

    // 加载分类
    loadCategories();

    // 加载数据
    refreshAll();

    // 绑定事件
    document.getElementById('transactionForm').addEventListener('submit', handleSubmit);

    // 类型切换
    document.querySelectorAll('.type-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.type-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            document.getElementById('transType').value = btn.dataset.type;
            updateCategories();
        });
    });

    // 加载更多
    document.querySelector('#loadMore button').addEventListener('click', loadMore);
});

// ===== API 请求封装 =====
async function api(path, options = {}) {
    const res = await fetch(path, {
        headers: { 'Content-Type': 'application/json' },
        ...options
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({ error: '请求失败' }));
        throw new Error(err.error || '请求失败');
    }
    return res.json();
}

// ===== 加载分类 =====
async function loadCategories() {
    try {
        categories = await api('/api/categories');
        updateCategories();
    } catch (e) {
        console.error('加载分类失败:', e);
    }
}

function updateCategories() {
    const type = document.getElementById('transType').value;
    const select = document.getElementById('category');
    const cats = categories[type] || [];

    select.innerHTML = cats.map(c => `<option value="${c}">${c}</option>`).join('');
}

// ===== 提交表单 =====
async function handleSubmit(e) {
    e.preventDefault();

    const form = e.target;
    const data = {
        type: document.getElementById('transType').value,
        amount: document.getElementById('amount').value,
        category: document.getElementById('category').value,
        note: document.getElementById('note').value,
        date: document.getElementById('date').value,
    };

    const btn = form.querySelector('.btn-submit');
    btn.textContent = '⏳ 保存中...';
    btn.disabled = true;

    try {
        await api('/api/transactions', {
            method: 'POST',
            body: JSON.stringify(data),
        });
        form.reset();
        document.getElementById('date').value = new Date().toISOString().split('T')[0];
        refreshAll();
    } catch (e) {
        alert('保存失败: ' + e.message);
    } finally {
        btn.textContent = '✅ 记一笔';
        btn.disabled = false;
    }
}

// ===== 刷新所有 =====
async function refreshAll() {
    currentPage = 1;
    hasMore = true;
    await Promise.all([
        loadTransactions(true),
        loadStatistics(),
    ]);
}

// ===== 加载账单列表 =====
async function loadTransactions(reset = false) {
    try {
        const data = await api(`/api/transactions?page=${currentPage}&per_page=50`);
        const list = document.getElementById('transactionList');

        if (reset) list.innerHTML = '';

        if (data.transactions.length === 0 && reset) {
            list.innerHTML = '<div style="text-align:center;color:#95a5a6;padding:20px;">还没有记录，记一笔吧！</div>';
            document.querySelector('#loadMore').style.display = 'none';
            return;
        }

        data.transactions.forEach(tx => {
            const item = document.createElement('div');
            item.className = 'transaction-item';
            item.innerHTML = `
                <div class="tx-left">
                    <div class="tx-icon ${tx.type}">${tx.type === 'expense' ? '💸' : '💰'}</div>
                    <div class="tx-info">
                        <div class="tx-category">${tx.category}</div>
                        ${tx.note ? `<div class="tx-note">${tx.note}</div>` : ''}
                    </div>
                </div>
                <div class="tx-right">
                    <div>
                        <div class="tx-amount ${tx.type}">${tx.type === 'expense' ? '-' : '+'}¥${tx.amount.toFixed(2)}</div>
                        <div class="tx-date">${tx.date}</div>
                    </div>
                    <button class="tx-delete" data-id="${tx.id}" title="删除">✕</button>
                </div>
            `;

            item.querySelector('.tx-delete').addEventListener('click', () => deleteTransaction(tx.id));
            list.appendChild(item);
        });

        hasMore = currentPage < data.pages;
        document.querySelector('#loadMore').style.display = hasMore ? 'block' : 'none';

    } catch (e) {
        console.error('加载账单失败:', e);
    }
}

async function loadMore() {
    currentPage++;
    await loadTransactions(false);
}

// ===== 删除账单 =====
async function deleteTransaction(id) {
    if (!confirm('确定要删除这条记录吗？')) return;

    try {
        await api(`/api/transactions/${id}`, { method: 'DELETE' });
        refreshAll();
    } catch (e) {
        alert('删除失败: ' + e.message);
    }
}

// ===== 加载统计 =====
async function loadStatistics() {
    try {
        const data = await api('/api/statistics');

        // 更新卡片
        document.getElementById('totalIncome').textContent = `¥${data.current.total_income.toFixed(2)}`;
        document.getElementById('totalExpense').textContent = `¥${data.current.total_expense.toFixed(2)}`;
        const balance = data.current.total_income - data.current.total_expense;
        document.getElementById('monthBalance').textContent =
            balance >= 0 ? `¥${balance.toFixed(2)}` : `-¥${Math.abs(balance).toFixed(2)}`;

        // 画图表
        drawExpenseChart(data.current.expense_by_category);
        drawTrendChart(data.monthly_trend);

    } catch (e) {
        console.error('加载统计失败:', e);
    }
}

// ===== 支出分类饼图 =====
function drawExpenseChart(expenseByCategory) {
    const ctx = document.getElementById('expenseChart').getContext('2d');

    if (expenseChart) expenseChart.destroy();

    const labels = Object.keys(expenseByCategory);
    const values = Object.values(expenseByCategory);
    const colors = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6',
                    '#1abc9c', '#e67e22', '#34495e', '#7f8c8d', '#c0392b'];

    expenseChart = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: labels.length ? labels : ['暂无数据'],
            datasets: [{
                data: labels.length ? values : [1],
                backgroundColor: colors.slice(0, Math.max(labels.length, 1)),
                borderWidth: 0,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: true,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { font: { size: 11 } }
                }
            }
        }
    });
}

// ===== 月度趋势折线图 =====
function drawTrendChart(monthlyTrend) {
    const ctx = document.getElementById('trendChart').getContext('2d');

    if (trendChart) trendChart.destroy();

    const labels = monthlyTrend.map(d => d.month);
    const incomes = monthlyTrend.map(d => d.income);
    const expenses = monthlyTrend.map(d => d.expense);

    trendChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [
                {
                    label: '收入',
                    data: incomes,
                    borderColor: '#27ae60',
                    backgroundColor: 'rgba(39, 174, 96, 0.1)',
                    tension: 0.3,
                    fill: true,
                },
                {
                    label: '支出',
                    data: expenses,
                    borderColor: '#e74c3c',
                    backgroundColor: 'rgba(231, 76, 60, 0.1)',
                    tension: 0.3,
                    fill: true,
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: true,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { font: { size: 11 } }
                }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: {
                        callback: v => '¥' + v.toFixed(0)
                    }
                }
            }
        }
    });
}
