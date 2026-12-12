'use strict';
// Materiały eksploatacyjne / magazyn: stany, przyjęcia, wydania, alerty niskiego stanu.
const crud = require('../crud');
const { db } = require('../db');
const { requirePerm } = require('../auth');
const { HttpError, uuid, now, insertSql, logActivity } = require('../util');

module.exports = crud({
  table: 'consumables',
  writePerm: 'consumables.write',
  order: 'LOWER(t.name)',
  search: ['t.name', 't.sku', 't.group_name'],
  filters: ['branch_id', 'group_name'],
  select: `SELECT t.*, b.name AS branch_name, l.name AS location_name, s.name AS supplier_name,
    CASE WHEN t.min_quantity IS NOT NULL AND t.quantity <= t.min_quantity THEN 1 ELSE 0 END AS low
    FROM consumables t LEFT JOIN branches b ON b.id = t.branch_id LEFT JOIN locations l ON l.id = t.location_id
    LEFT JOIN suppliers s ON s.id = t.supplier_id`,
  fields: {
    name: { type: 'string', required: true, label: 'Nazwa' }, sku: 'string', group_name: 'string', unit: 'string',
    min_quantity: 'number', unit_price: 'number', branch_id: 'string', location_id: 'string', supplier_id: 'string', notes: 'string',
  },
  csv: [
    { key: 'name', label: 'Nazwa' }, { key: 'sku', label: 'Kod / SKU' }, { key: 'group_name', label: 'Grupa' }, { key: 'quantity', label: 'Stan' },
    { key: 'unit', label: 'J.m.' }, { key: 'min_quantity', label: 'Stan minimalny' }, { key: 'unit_price', label: 'Cena jedn.' },
    { key: 'branch_name', label: 'Oddział' }, { key: 'location_name', label: 'Lokalizacja' }, { key: 'supplier_name', label: 'Dostawca' },
  ],
  extend(r, { getOne }) {
    r.get('/:id/movements', async (req, res) => {
      res.json(await db.all(`SELECT m.*, e.first_name || ' ' || e.last_name AS employee_name FROM stock_movements m
        LEFT JOIN employees e ON e.id = m.employee_id WHERE m.consumable_id = ? ORDER BY m.created_at DESC LIMIT 500`, [req.params.id]));
    });
    // kind: in (przyjęcie), out (wydanie), adjust (korekta do stanu = quantity)
    r.post('/:id/move', requirePerm('consumables.write'), async (req, res) => {
      const item = await getOne(req.params.id);
      const kind = req.body?.kind;
      const qty = Number(String(req.body?.quantity ?? '').replace(',', '.'));
      if (!['in', 'out', 'adjust'].includes(kind)) throw new HttpError(400, 'Nieprawidłowy rodzaj ruchu');
      if (!Number.isFinite(qty) || qty < 0 || (kind !== 'adjust' && qty === 0)) throw new HttpError(400, 'Podaj prawidłową ilość');
      await db.tx(async (t) => {
        const cur = await t.get('SELECT quantity FROM consumables WHERE id = ?', [item.id]);
        const delta = kind === 'in' ? qty : kind === 'out' ? -qty : qty - cur.quantity;
        const after = cur.quantity + delta;
        if (after < 0) throw new HttpError(409, `Niewystarczający stan (dostępne: ${cur.quantity} ${item.unit || ''})`);
        await t.run('UPDATE consumables SET quantity = ? WHERE id = ?', [after, item.id]);
        await t.run(...insertSql('stock_movements', {
          id: uuid(), consumable_id: item.id, delta, kind, quantity_after: after, employee_id: req.body?.employee_id || null,
          note: req.body?.note ? String(req.body.note).slice(0, 1000) : null, created_by: req.user.name, created_at: now(),
        }));
        const label = { in: 'Przyjęcie', out: 'Wydanie', adjust: 'Korekta' }[kind];
        await logActivity(req, 'stock', 'consumables', item.id, `${label}: ${item.name} ${delta > 0 ? '+' : ''}${delta} → ${after}`, t);
      });
      res.json(await getOne(item.id));
    });
  },
});
