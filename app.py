import os
from flask import Flask, request, jsonify, render_template
from flask_cors import CORS
from datetime import datetime, date
from models import db, Transaction

app = Flask(__name__)

# ====== 安全配置（从环境变量读取）======
app.config['SECRET_KEY'] = os.environ.get('SECRET_KEY', os.urandom(24).hex())
app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False

# 数据库：生产用 PostgreSQL（Railway 自动配），本地用 SQLite
database_url = os.environ.get('DATABASE_URL')
if database_url:
    # Railway 的 PostgreSQL 连接串是 postgres:// 开头，SQLAlchemy 需要 postgresql://
    if database_url.startswith('postgres://'):
        database_url = database_url.replace('postgres://', 'postgresql://', 1)
    app.config['SQLALCHEMY_DATABASE_URI'] = database_url
else:
    app.config['SQLALCHEMY_DATABASE_URI'] = 'sqlite:///finance.db'

# CORS：生产环境只允许自己的域名
is_production = os.environ.get('RAILWAY_ENVIRONMENT') is not None
if is_production:
    railway_domain = os.environ.get('RAILWAY_PUBLIC_DOMAIN', '')
    allowed_origins = [f'https://{railway_domain}'] if railway_domain else []
    CORS(app, origins=allowed_origins, supports_credentials=True)
else:
    CORS(app)

db.init_app(app)

# 创建数据库表
with app.app_context():
    db.create_all()


# ====== 分类选项 ======
CATEGORIES = {
    'expense': ['餐饮', '交通', '购物', '娱乐', '住房', '水电', '医疗', '教育', '通讯', '其他'],
    'income': ['工资', '兼职', '投资', '红包', '其他'],
}


@app.route('/')
def index():
    """首页"""
    return render_template('index.html')


@app.route('/api/categories')
def get_categories():
    """获取分类"""
    return jsonify(CATEGORIES)


@app.route('/api/transactions', methods=['GET'])
def list_transactions():
    """获取账单列表"""
    page = request.args.get('page', 1, type=int)
    per_page = request.args.get('per_page', 50, type=int)

    pagination = Transaction.query.order_by(
        Transaction.date.desc(),
        Transaction.created_at.desc()
    ).paginate(page=page, per_page=per_page, error_out=False)

    return jsonify({
        'transactions': [t.to_dict() for t in pagination.items],
        'total': pagination.total,
        'pages': pagination.pages,
        'current_page': pagination.page,
    })


@app.route('/api/transactions', methods=['POST'])
def add_transaction():
    """添加账单"""
    data = request.get_json()

    if not data or 'type' not in data or 'amount' not in data or 'category' not in data:
        return jsonify({'error': '缺少必要字段'}), 400

    if data['type'] not in ('income', 'expense'):
        return jsonify({'error': '类型只能是 income 或 expense'}), 400

    try:
        amount = float(data['amount'])
        if amount <= 0:
            return jsonify({'error': '金额必须大于0'}), 400
    except (ValueError, TypeError):
        return jsonify({'error': '金额格式不正确'}), 400

    trans = Transaction(
        type=data['type'],
        amount=amount,
        category=data['category'],
        note=data.get('note', ''),
        date=datetime.strptime(data.get('date', date.today().isoformat()), '%Y-%m-%d').date(),
    )

    db.session.add(trans)
    db.session.commit()

    return jsonify(trans.to_dict()), 201


@app.route('/api/transactions/<int:trans_id>', methods=['PUT'])
def update_transaction(trans_id):
    """修改账单"""
    trans = Transaction.query.get_or_404(trans_id)
    data = request.get_json()

    if 'type' in data and data['type'] not in ('income', 'expense'):
        return jsonify({'error': '类型只能是 income 或 expense'}), 400
    if 'type' in data:
        trans.type = data['type']
    if 'amount' in data:
        try:
            amount = float(data['amount'])
            if amount <= 0:
                return jsonify({'error': '金额必须大于0'}), 400
            trans.amount = amount
        except (ValueError, TypeError):
            return jsonify({'error': '金额格式不正确'}), 400
    if 'category' in data:
        trans.category = data['category']
    if 'note' in data:
        trans.note = data['note']
    if 'date' in data:
        trans.date = datetime.strptime(data['date'], '%Y-%m-%d').date()

    db.session.commit()
    return jsonify(trans.to_dict())


@app.route('/api/transactions/<int:trans_id>', methods=['DELETE'])
def delete_transaction(trans_id):
    """删除账单"""
    trans = Transaction.query.get_or_404(trans_id)
    db.session.delete(trans)
    db.session.commit()
    return jsonify({'message': '已删除'}), 200


@app.route('/api/statistics')
def get_statistics():
    """获取统计数据"""
    year = request.args.get('year', datetime.now().year, type=int)
    month = request.args.get('month', datetime.now().month, type=int)

    from sqlalchemy import func, extract

    month_txns = Transaction.query.filter(
        extract('year', Transaction.date) == year,
        extract('month', Transaction.date) == month,
    ).all()

    expense_by_category = {}
    income_by_category = {}
    total_income = 0
    total_expense = 0

    for t in month_txns:
        if t.type == 'income':
            total_income += t.amount
            income_by_category[t.category] = income_by_category.get(t.category, 0) + t.amount
        else:
            total_expense += t.amount
            expense_by_category[t.category] = expense_by_category.get(t.category, 0) + t.amount

    # 近6个月趋势
    monthly_trend = []
    for i in range(5, -1, -1):
        m = month - i
        y = year
        while m <= 0:
            m += 12
            y -= 1

        month_data = Transaction.query.filter(
            extract('year', Transaction.date) == y,
            extract('month', Transaction.date) == m,
        ).all()

        inc = sum(t.amount for t in month_data if t.type == 'income')
        exp = sum(t.amount for t in month_data if t.type == 'expense')

        monthly_trend.append({
            'month': f'{y}-{m:02d}',
            'income': round(inc, 2),
            'expense': round(exp, 2),
        })

    # 总体余额
    all_income = db.session.query(func.sum(Transaction.amount)).filter(
        Transaction.type == 'income'
    ).scalar() or 0

    all_expense = db.session.query(func.sum(Transaction.amount)).filter(
        Transaction.type == 'expense'
    ).scalar() or 0

    return jsonify({
        'current': {
            'total_income': round(total_income, 2),
            'total_expense': round(total_expense, 2),
            'balance': round(total_income - total_expense, 2),
            'expense_by_category': expense_by_category,
            'income_by_category': income_by_category,
        },
        'monthly_trend': monthly_trend,
        'overall_balance': round(all_income - all_expense, 2),
    })


# ====== 生产环境入口（Railway 用 gunicorn 调用）======
if __name__ == '__main__':
    debug_mode = not is_production
    app.run(host='0.0.0.0', port=int(os.environ.get('PORT', 5000)), debug=debug_mode)
