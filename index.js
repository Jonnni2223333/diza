
// BOT - ready to deploy
const fs = require('fs');
const path = require('path');
const express = require('express');
const { Telegraf } = require('telegraf');

const BOT_TOKEN = process.env.BOT_TOKEN || '<PUT_TOKEN_IN_ENV>';
const ADMIN_CHAT_ID = "8499280765";

if(!BOT_TOKEN) {
  console.error('ERROR: BOT_TOKEN is not set');
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

const CATALOG_PATH = path.join(__dirname, 'catalog.json');
const ORDERS_PATH = path.join(__dirname, 'orders.json');

function loadCatalog(){
  return JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
}
function saveOrderObj(obj){
  let arr = [];
  try { arr = JSON.parse(fs.readFileSync(ORDERS_PATH,'utf8')); } catch(e){ arr = []; }
  arr.push(obj);
  fs.writeFileSync(ORDERS_PATH, JSON.stringify(arr, null, 2));
}
const catalog = loadCatalog();

const sessions = new Map();

function getSession(userId){
  if(!sessions.has(userId)){
    sessions.set(userId, {
      phone: null,
      mode: null,
      event: null,
      cart: {},
      address: null,
      comment: null,
      waiting: null
    });
  }
  return sessions.get(userId);
}

function findItemById(id){
  for(const cat of catalog.categories){
    const it = cat.items.find(x => x.id === id);
    if(it) return it;
  }
  return null;
}
function cartSummaryFor(userId){
  const s = getSession(userId);
  let subtotal = 0;
  const list = [];
  for(const id in s.cart){
    const qty = s.cart[id];
    const it = findItemById(id);
    if(!it) continue;
    const total = it.price * qty;
    subtotal += total;
    list.push({ id: id, title: it.title, qty: qty, price: it.price, total: total });
  }
  const delivery = (s.mode === 'delivery' && subtotal>0) ? (catalog.meta.delivery_flat || 0) : 0;
  return { items: list, subtotal: subtotal, delivery: delivery, total: subtotal + delivery, address: s.address, comment: s.comment, phone: s.phone };
}

bot.start(async (ctx) => {
  const s = getSession(ctx.from.id);
  const welcome = "Привет! Это магазин. Подтвердите номер телефона или продолжите без него.";
  const kb = {
    reply_markup: {
      one_time_keyboard: true,
      keyboard: [
        [{ text: '📲 Поделиться номером', request_contact: true }],
        [{ text: 'Продолжить без номера' }]
      ]
    }
  };
  await ctx.reply(welcome);
  await ctx.reply('Нажмите кнопку ниже, чтобы поделиться номером (рекомендуется):', kb);
});

bot.on('contact', async (ctx) => {
  const phone = ctx.message.contact.phone_number;
  const s = getSession(ctx.from.id);
  s.phone = phone;
  await ctx.reply("Номер сохранён: " + phone, { reply_markup: { remove_keyboard: true }});
  await askPickupOrDelivery(ctx);
});

bot.hears('Продолжить без номера', async (ctx) => {
  const s = getSession(ctx.from.id);
  s.phone = null;
  await ctx.reply('Окей — продолжим без номера.', { reply_markup: { remove_keyboard: true }});
  await askPickupOrDelivery(ctx);
});

async function askPickupOrDelivery(ctx){
  const kb = {
    reply_markup: {
      inline_keyboard: [
        [{ text: '🏬 Самовывоз', callback_data: 'mode_pickup' }, { text: '🚚 Доставка', callback_data: 'mode_delivery' }]
      ]
    }
  };
  await ctx.reply('Выберите способ получения:', kb);
}

bot.action('mode_pickup', async (ctx) => {
  const s = getSession(ctx.from.id);
  s.mode = 'pickup';
  await ctx.answerCbQuery();
  await ctx.reply('Вы выбрали: Самовывоз.');
  await askEventCategory(ctx);
});
bot.action('mode_delivery', async (ctx) => {
  const s = getSession(ctx.from.id);
  s.mode = 'delivery';
  await ctx.answerCbQuery();
  await ctx.reply('Вы выбрали: Доставка.');
  await askEventCategory(ctx);
});

async function askEventCategory(ctx){
  const keyboard = catalog.categories.map(cat => [{ text: cat.title, callback_data: 'cat_' + cat.id }]);
  await ctx.reply('Выберите тип мероприятия:', { reply_markup: { inline_keyboard: keyboard }});
}

bot.action(/cat_(.+)/, async (ctx) => {
  await ctx.answerCbQuery();
  const catId = ctx.match[1];
  const cat = catalog.categories.find(c => c.id === catId);
  if(!cat) return ctx.reply('Категория не найдена.');
  const s = getSession(ctx.from.id);
  s.event = catId;
  for(const item of cat.items){
    const caption = "*" + item.title + "* — " + item.price + catalog.meta.currency + "\n\n" + item.description;
    try{
      await ctx.replyWithPhoto({ url: item.image }, {
        caption: caption,
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [{ text: '➕ Добавить в корзину', callback_data: 'add_' + item.id }],
            [{ text: 'Подробнее', callback_data: 'show_' + item.id }]
          ]
        }
      });
    }catch(e){
      // fallback if image fails
      await ctx.reply(caption);
    }
  }
  await ctx.reply('Чтобы посмотреть корзину и оформить заказ используйте /cart');
});

bot.action(/show_(.+)/, async (ctx) => {
  await ctx.answerCbQuery();
  const id = ctx.match[1];
  const it = findItemById(id);
  if(!it) return ctx.reply('Товар не найден.');
  try{
    await ctx.replyWithPhoto({ url: it.image }, { caption: "*" + it.title + "* — " + it.price + catalog.meta.currency + "\n\n" + it.description, parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: [[{ text: '➕ Добавить 1', callback_data: 'add_' + id + '_1' }, { text: '➕ Добавить 2', callback_data: 'add_' + id + '_2' }], [{ text: '◀️ Вернуться', callback_data: 'back_to_categories' }]] }});
  }catch(e){
    await ctx.reply("*" + it.title + "* — " + it.price + catalog.meta.currency + "\n\n" + it.description, { parse_mode: 'Markdown' });
  }
});

bot.action('back_to_categories', async (ctx) => {
  await ctx.answerCbQuery();
  await askEventCategory(ctx);
});

bot.action(/add_(.+)_(\d+)/, async (ctx) => {
  await ctx.answerCbQuery();
  const id = ctx.match[1], qty = parseInt(ctx.match[2],10);
  const s = getSession(ctx.from.id);
  s.cart[id] = (s.cart[id] || 0) + qty;
  await ctx.reply('Добавлено в корзину.');
});
bot.action(/add_(.+)/, async (ctx) => {
  await ctx.answerCbQuery();
  const id = ctx.match[1];
  const s = getSession(ctx.from.id);
  s.cart[id] = (s.cart[id] || 0) + 1;
  await ctx.reply('Добавлено в корзину.');
});

bot.command('cart', async (ctx) => {
  await showCart(ctx);
});

async function showCart(ctx){
  const s = getSession(ctx.from.id);
  const sum = cartSummaryFor(ctx.from.id);
  if(sum.items.length === 0) return ctx.reply('Ваша корзина пуста. /menu чтобы открыть каталог');
  let text = '🧾 *Корзина*\n\n';
  sum.items.forEach((it, idx) => {
    text += (idx+1) + '. ' + it.title + '\n    ' + it.qty + ' x ' + it.price + catalog.meta.currency + ' = ' + it.total + catalog.meta.currency + '\n';
  });
  text += '\n*Сумма:* ' + sum.subtotal + catalog.meta.currency + '\\n*Доставка:* ' + sum.delivery + catalog.meta.currency + '\\n*Итого:* ' + sum.total + catalog.meta.currency + '\\n';
  if(s.address) text += '\\n📍 Адрес: ' + s.address + '\\n';
  if(s.phone) text += '\\n📞 Телефон: ' + s.phone + '\\n';
  if(s.comment) text += '\\n💬 Комментарий: ' + s.comment + '\\n';
  const inline = [];
  for(const it of sum.items){
    inline.push([
      { text: '-', callback_data: 'dec_' + it.id },
      { text: String(it.qty), callback_data: 'noop' },
      { text: '+', callback_data: 'inc_' + it.id },
      { text: 'Удалить', callback_data: 'del_' + it.id }
    ]);
  }
  inline.push([{ text: '✏️ Добавить комментарий', callback_data: 'add_comment' }]);
  inline.push([{ text: '📍 Указать адрес', callback_data: 'set_address' }]);
  inline.push([{ text: '💳 Оформить заказ', callback_data: 'checkout' }]);
  await ctx.replyWithMarkdown(text, { reply_markup: { inline_keyboard: inline }});
}

bot.action(/inc_(.+)/, async (ctx) => {
  await ctx.answerCbQuery();
  const id = ctx.match[1];
  const s = getSession(ctx.from.id);
  s.cart[id] = (s.cart[id] || 0) + 1;
  await showCart(ctx);
});
bot.action(/dec_(.+)/, async (ctx) => {
  await ctx.answerCbQuery();
  const id = ctx.match[1];
  const s = getSession(ctx.from.id);
  s.cart[id] = Math.max(0, (s.cart[id]||0) - 1);
  if(s.cart[id] === 0) delete s.cart[id];
  await showCart(ctx);
});
bot.action(/del_(.+)/, async (ctx) => {
  await ctx.answerCbQuery();
  const id = ctx.match[1];
  const s = getSession(ctx.from.id);
  delete s.cart[id];
  await showCart(ctx);
});

bot.action('add_comment', async (ctx) => {
  await ctx.answerCbQuery();
  const s = getSession(ctx.from.id);
  s.waiting = 'comment';
  await ctx.reply('Напишите комментарий к заказу.');
});
bot.action('set_address', async (ctx) => {
  await ctx.answerCbQuery();
  const s = getSession(ctx.from.id);
  s.waiting = 'address';
  await ctx.reply('Отправьте адрес доставки.');
});

bot.on('text', async (ctx) => {
  const s = getSession(ctx.from.id);
  if(s.waiting === 'comment'){
    s.comment = ctx.message.text;
    s.waiting = null;
    return ctx.reply('Комментарий сохранён. /cart чтобы посмотреть корзину');
  }
  if(s.waiting === 'address'){
    s.address = ctx.message.text;
    s.waiting = null;
    return ctx.reply('Адрес сохранён. /cart чтобы посмотреть корзину');
  }
});

bot.action('checkout', async (ctx) => {
  await ctx.answerCbQuery();
  const s = getSession(ctx.from.id);
  const sum = cartSummaryFor(ctx.from.id);
  if(sum.items.length === 0) return ctx.reply('Корзина пуста.');
  if(s.mode === 'delivery' && !s.address) return ctx.reply('Укажите адрес доставки перед оформлением (/cart → Указать адрес).');
  if(!s.phone) return ctx.reply('Рекомендуется указать номер телефона (для связи). /start чтобы поделиться номером.');
  const order = {
    id: 'ORD_' + Date.now(),
    userId: ctx.from.id,
    userName: ctx.from.username || (ctx.from.first_name||'') + ' ' + (ctx.from.last_name||''),
    phone: s.phone,
    address: s.address,
    mode: s.mode,
    event: s.event,
    items: sum.items,
    subtotal: sum.subtotal,
    delivery: sum.delivery,
    total: sum.total,
    comment: s.comment,
    status: 'new',
    created_at: new Date().toISOString()
  };
  saveOrderObj(order);
  const adminText = '🆕 *Новый заказ:* ' + order.id + '\\nОт: ' + order.userName + ' (' + order.userId + ')\\nТел: ' + (order.phone || '—') + '\\nРежим: ' + order.mode + '\\nАдрес: ' + (order.address || '—') + '\\nСумма: ' + order.total + catalog.meta.currency + '\\n\\nТовары:\\n' + order.items.map(it => '• ' + it.title + ' x' + it.qty + ' = ' + it.total + catalog.meta.currency).join('\\n') + '\\n\\nКоммент: ' + (order.comment || '—');
  const adminKb = {
    reply_markup: {
      inline_keyboard: [
        [{ text: '✅ Одобрить', callback_data: 'admin_approve_' + order.id }, { text: '🚚 В пути', callback_data: 'admin_inway_' + order.id }],
        [{ text: '📦 Доставлен', callback_data: 'admin_done_' + order.id }, { text: '❌ Отменить', callback_data: 'admin_cancel_' + order.id }],
        [{ text: '💳 Отметить оплаченным', callback_data: 'admin_paid_' + order.id }]
      ]
    },
    parse_mode: 'Markdown'
  };
  if(ADMIN_CHAT_ID){
    try{
      await bot.telegram.sendMessage(ADMIN_CHAT_ID, adminText, adminKb);
    }catch(e){
      console.error('Failed to send admin message', e);
    }
  }
  sessions.set(ctx.from.id, Object.assign(getSession(ctx.from.id), { cart: {}, comment: null }));
  await ctx.reply('Заказ оформлен! Ожидайте подтверждения от магазина.');
});

bot.action(/admin_(.+)_(ORD_.+)/, async (ctx) => {
  await ctx.answerCbQuery();
  const action = ctx.match[1];
  const orderId = ctx.match[2];
  let arr = [];
  try { arr = JSON.parse(fs.readFileSync(ORDERS_PATH,'utf8')); } catch(e) { arr = []; }
  const idx = arr.findIndex(o => o.id === orderId);
  if(idx === -1) return ctx.reply('Заказ не найден в локальном хранилище.');
  const order = arr[idx];
  if(action === 'approve') order.status = 'approved';
  if(action === 'inway') order.status = 'inway';
  if(action === 'done') order.status = 'delivered';
  if(action === 'cancel') order.status = 'cancelled';
  if(action === 'paid') order.status = 'paid';
  arr[idx] = order;
  fs.writeFileSync(ORDERS_PATH, JSON.stringify(arr, null, 2));
  const userMsg = 'Статус вашего заказа ' + order.id + ' изменён: *' + order.status + '*';
  try {
    await bot.telegram.sendMessage(order.userId, userMsg, { parse_mode: 'Markdown' });
    await ctx.reply('Статус обновлён и клиент уведомлён.');
  } catch(e) {
    console.error('Notify client failed', e);
    await ctx.reply('Статус обновлён, но не удалось уведомить клиента.');
  }
});

bot.action('noop', async (ctx) => { await ctx.answerCbQuery(); });

const app = express();
app.use(express.json());
app.get('/', (req,res) => res.send('Bot is running'));
app.post('/webhook', (req,res) => {
  bot.handleUpdate(req.body).then(()=>res.sendStatus(200)).catch(err=>{ console.error(err); res.sendStatus(500); });
});

const PORT = process.env.PORT || 3000;

// --- Admin panel routes added by assistant ---
const fs = require('fs');
const path = require('path');
app.use('/static', require('express').static(path.join(__dirname, 'static')));

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin', 'index.html'));
});

app.get('/admin/orders', (req, res) => {
  const ordersPath = path.join(__dirname, 'orders.json');
  let orders = [];
  try { orders = JSON.parse(fs.readFileSync(ordersPath,'utf8')||'[]'); } catch(e){ orders = []; }
  res.json(orders);
});

app.post('/admin/order/:id/status', express.json(), (req, res) => {
  const id = req.params.id;
  const newStatus = req.body.status;
  const ordersPath = path.join(__dirname, 'orders.json');
  let orders = [];
  try { orders = JSON.parse(fs.readFileSync(ordersPath,'utf8')||'[]'); } catch(e){ orders = []; }
  let found = false;
  orders = orders.map(o => { if(String(o.id)===String(id)){ o.status = newStatus; found=true } return o; });
  try { fs.writeFileSync(ordersPath, JSON.stringify(orders,null,2)); } catch(e){}
  res.json({ok: found});
});
// --- end admin panel ---

app.listen(PORT, () => {
  console.log('Server listening on ' + PORT);
});
