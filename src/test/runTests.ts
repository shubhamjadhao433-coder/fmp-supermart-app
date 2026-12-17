import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import app from '../../server.ts';
import { seedFirestoreIfEmpty, productsRepo, usersRepo } from '../server/firestoreDb.ts';

let testsPassed = 0;
let testsFailed = 0;

async function test(name: string, fn: () => Promise<void>) {
  try {
    process.stdout.write(`⏳ Running: ${name}... `);
    await fn();
    console.log('✅ PASSED');
    testsPassed++;
  } catch (err: any) {
    console.log('❌ FAILED');
    console.error(`   Error: ${err?.stack || err?.message || err}`);
    testsFailed++;
  }
}

async function main() {
  console.log('\n======================================================');
  console.log('🧪 Starting Automated Tests for S Kirana');
  console.log('   Single Dark-Store Grocery Delivery Backend Verification');
  console.log('======================================================\n');

  const server = app.listen(0);
  const address = server.address() as any;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const suffix = `${Date.now().toString().slice(-4)}${Math.floor(10 + Math.random() * 89)}`;
  const adminPhone = `9871${suffix}`;
  const adminPassword = `AdminTest@${crypto.randomBytes(4).toString('hex')}1`;
  const customerPhone = `9823${suffix}`;
  const customer2Phone = `9824${suffix}`;
  const customerPassword = `CustTest@${crypto.randomBytes(4).toString('hex')}1`;
  const riderPhone = `9891${suffix}`;
  const riderInitialPass = `RiderInit@${crypto.randomBytes(4).toString('hex')}1`;
  const riderResetPass = `RiderNext@${crypto.randomBytes(4).toString('hex')}2`;

  let adminToken = '';
  let adminUserId = 0;
  let customerToken = '';
  let customerId = 0;
  let customer2Token = '';
  let riderToken = '';
  let riderId = 0;
  let supplierId = 0;
  let createdProductId = 0;
  let secondProductId = 0;
  let raceProductAId = 0;
  let raceProductBId = 0;
  let createdSlotId = 0;
  let uploadedImageId = '';

  let origDeliverySettings: any = null;

  try {
    await seedFirestoreIfEmpty();

    // Provision an isolated test Admin account in usersRepo cleanly without hardcoded production secrets
    const adminHash = await bcrypt.hash(adminPassword, 10);
    const createdAdmin = await usersRepo.create({
      phone: adminPhone,
      name: 'S Kirana Test Admin',
      email: `testadmin.${suffix}@skirana.in`,
      role: 'admin',
      password_hash: adminHash,
      address: 'S Kirana Dark Store',
      landmark: 'Test Hub',
      city: 'Karanja Lad',
      pincode: '444105',
      is_active: true,
      created_at: new Date().toISOString()
    });
    adminUserId = createdAdmin.id;

    // 1. Health check & removed multi-store surface verification
    await test('Health check returns S Kirana single dark-store status & multi-store endpoints are removed', async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      const data = await res.json();
      assert.strictEqual(res.status, 200);
      assert.strictEqual(data.status, 'healthy');
      assert.strictEqual(data.app, 'S Kirana');
      assert.strictEqual(data.businessRules?.paymentMode, 'Cash on Delivery (COD)');

      for (const retiredPath of ['/api/stores/nearby', '/api/store-owner/my-store', '/api/stores/register']) {
        const retiredRes = await fetch(`${baseUrl}${retiredPath}`);
        assert.strictEqual(retiredRes.status, 404, `Retired endpoint ${retiredPath} must return 404`);
      }
    });

    // 2. Customer registration, role spoofing protection, login & error cases
    await test('Customer registration, login, role spoofing guard & invalid credential handling', async () => {
      // Attempting to register as admin or store_owner must return 403 Forbidden
      for (const blockedRole of ['admin', 'store_owner']) {
        const spoofRes = await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phone: `9820${suffix}`,
            name: `Spoof ${blockedRole}`,
            password: customerPassword,
            role: blockedRole
          })
        });
        assert.strictEqual(spoofRes.status, 403, `Public registration with role=${blockedRole} must return 403`);
      }

      // Tampered/invalid JWT must return 401
      const badJwtRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: 'Bearer invalid.tampered.token' }
      });
      assert.strictEqual(badJwtRes.status, 401, 'Invalid JWT must return 401');

      // Attempting to register with role=rider must still force customer role
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: customerPhone,
          name: 'Amol Deshmukh',
          email: `amol.${suffix}@example.com`,
          password: customerPassword,
          role: 'rider', // Spoof attempt must be forced to customer
          address: 'Station Road, Near Court',
          landmark: 'District Court',
          city: 'Karanja Lad',
          pincode: '444105'
        })
      });
      const regData = await regRes.json();
      assert.strictEqual(regRes.status, 201);
      assert.strictEqual(regData.user.role, 'customer', 'Public registration must enforce customer role');
      customerId = regData.user.id;

      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: customerPhone, password: customerPassword })
      });
      assert.strictEqual(loginRes.status, 200);
      const loginData = await loginRes.json();
      assert.ok(loginData.token);
      customerToken = loginData.token;

      const meRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${customerToken}` }
      });
      assert.strictEqual(meRes.status, 200);
      assert.strictEqual((await meRes.json()).user.id, customerId);

      const unauthRes = await fetch(`${baseUrl}/api/auth/me`);
      assert.strictEqual(unauthRes.status, 401);

      const badPassRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: customerPhone, password: 'WrongPassword!123' })
      });
      assert.strictEqual(badPassRes.status, 401);
      assert.ok((await badPassRes.json()).error.includes('Incorrect password'));

      const unknownRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '9999900000', password: 'SomePassword!123' })
      });
      assert.strictEqual(unknownRes.status, 401);
      assert.ok((await unknownRes.json()).error.includes('No account found'));
    });

    // 3. Admin auth, RBAC, Supplier creation, Product CRUD & Wholesale Cost Privacy
    await test('Admin authentication, RBAC, Supplier creation, Product CRUD & wholesale cost privacy', async () => {
      const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: adminPhone, password: adminPassword })
      });
      assert.strictEqual(adminLoginRes.status, 200);
      const adminData = await adminLoginRes.json();
      assert.strictEqual(adminData.user.role, 'admin');
      adminToken = adminData.token;

      const custAdminBlock = await fetch(`${baseUrl}/api/admin/stats`, {
        headers: { Authorization: `Bearer ${customerToken}` }
      });
      assert.strictEqual(custAdminBlock.status, 403, 'Customer must receive 403 on Admin stats');

      const custRiderBlock = await fetch(`${baseUrl}/api/rider/assigned-orders`, {
        headers: { Authorization: `Bearer ${customerToken}` }
      });
      assert.strictEqual(custRiderBlock.status, 403, 'Customer must receive 403 on Rider endpoints');

      // Create Supplier
      const supRes = await fetch(`${baseUrl}/api/suppliers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          name: `Mahalaxmi Agro Traders ${suffix}`,
          phone: '9822001122',
          contact_person: 'Rajesh Agrawal',
          city: 'Akola',
          gst_number: '27AABCM1234F1Z5'
        })
      });
      assert.strictEqual(supRes.status, 201);
      supplierId = (await supRes.json()).id;

      // Create Loose Product with Quantity Pricing Slabs & Wholesale Cost
      const prodRes = await fetch(`${baseUrl}/api/products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          category_id: 1,
          name: `Test Sharbati Wheat ${suffix}`,
          brand: 'S Kirana Gold',
          unit: '1 kg',
          product_type: 'loose',
          price: 50,
          mrp: 60,
          purchase_cost: 38,
          stock: 25,
          supplier_id: supplierId,
          min_order_qty: 0.5,
          max_order_qty: 10,
          pricing_slabs: [
            { min_qty: 2, max_qty: 4.99, price_per_unit: 45, label: '2kg+ Saver' },
            { min_qty: 5, max_qty: null, price_per_unit: 40, label: '5kg+ Bulk' }
          ],
          description: 'Clean MP Sharbati wheat grains'
        })
      });
      assert.strictEqual(prodRes.status, 201);
      const createdProd = await prodRes.json();
      createdProductId = createdProd.id;
      assert.strictEqual(createdProd.purchase_cost, 38);

      // Create a packaged second product
      const prod2Res = await fetch(`${baseUrl}/api/products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          category_id: 4,
          name: `Test Cow Ghee ${suffix}`,
          brand: 'Govind',
          unit: '500 ml',
          product_type: 'packaged',
          price: 320,
          mrp: 350,
          purchase_cost: 280,
          stock: 20
        })
      });
      assert.strictEqual(prod2Res.status, 201);
      secondProductId = (await prod2Res.json()).id;

      // Verify public product catalog strips wholesale fields
      const pubRes = await fetch(`${baseUrl}/api/products/${createdProductId}`);
      assert.strictEqual(pubRes.status, 200);
      const pubProd = await pubRes.json();
      assert.strictEqual(pubProd.purchase_cost, undefined, 'Public API must strip purchase_cost');
      assert.strictEqual(pubProd.supplier_id, undefined, 'Public API must strip supplier_id');

      // Verify public GET /api/categories & GET /api/products show newly created active products and hide disabled ones
      const pubCatsRes = await fetch(`${baseUrl}/api/categories`);
      assert.strictEqual(pubCatsRes.status, 200);
      const pubCats = await pubCatsRes.json();
      assert.ok(Array.isArray(pubCats) && pubCats.length > 0, 'Public categories must return active sections');

      const pubListRes = await fetch(`${baseUrl}/api/products`);
      assert.strictEqual(pubListRes.status, 200);
      const pubList = await pubListRes.json();
      const matchedPub = pubList.find((p: any) => p.id === createdProductId);
      assert.ok(matchedPub, 'Newly created active product must appear in public GET /api/products');
      assert.ok(matchedPub.category_name && matchedPub.category_slug, 'Public product must include category mapping');

      // Disable & re-enable product via Admin status route -> must hide then reappear on public storefront
      const disableRes = await fetch(`${baseUrl}/api/admin/products/${createdProductId}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ is_active: false, reason: 'Catalog visibility test' })
      });
      assert.strictEqual(disableRes.status, 200);
      const hiddenList = await (await fetch(`${baseUrl}/api/products`)).json();
      assert.strictEqual(hiddenList.some((p: any) => p.id === createdProductId), false, 'Disabled product must be hidden from public catalog');

      const enableRes = await fetch(`${baseUrl}/api/admin/products/${createdProductId}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ is_active: true, reason: 'Restore catalog visibility test' })
      });
      assert.strictEqual(enableRes.status, 200);
      const restoredList = await (await fetch(`${baseUrl}/api/products`)).json();
      assert.strictEqual(restoredList.some((p: any) => p.id === createdProductId), true, 'Re-enabled product must reappear in public catalog');

      // Verify Admin catalog exposes wholesale fields
      const admProdsRes = await fetch(`${baseUrl}/api/admin/products`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(admProdsRes.status, 200);
      const admProds = await admProdsRes.json();
      const matchedAdm = admProds.find((p: any) => p.id === createdProductId);
      assert.ok(matchedAdm && matchedAdm.purchase_cost === 38, 'Admin products must include purchase_cost');
    });

    // 4. Stock adjustment & Supplier Purchase Order Receiving
    await test('Admin stock adjustment, inventory logs & Supplier PO stock receiving', async () => {
      // Manual stock adjust 25 -> 30
      const adjRes = await fetch(`${baseUrl}/api/products/${createdProductId}/stock`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ stock: 30, reason: 'Physical shelf count sync' })
      });
      assert.strictEqual(adjRes.status, 200);
      assert.strictEqual((await adjRes.json()).stock, 30);

      // Create Purchase Order (+15 units)
      const poRes = await fetch(`${baseUrl}/api/purchase-orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          supplier_id: supplierId,
          notes: 'Weekly grain procurement',
          items: [{ product_id: createdProductId, quantity: 15, unit_cost: 37 }]
        })
      });
      assert.strictEqual(poRes.status, 201);
      const po = await poRes.json();
      assert.strictEqual(po.status, 'pending');

      // Receive Purchase Order -> stock becomes 30 + 15 = 45
      const recvRes = await fetch(`${baseUrl}/api/purchase-orders/${po.id}/receive`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(recvRes.status, 200);
      const prodAfterPo = await productsRepo.findById(createdProductId);
      assert.strictEqual(prodAfterPo?.stock, 45, 'Receiving PO must increment product stock');

      // Verify Inventory Logs record adjust + purchase_receive
      const logsRes = await fetch(`${baseUrl}/api/admin/inventory-logs`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(logsRes.status, 200);
      const logs = await logsRes.json();
      assert.ok(logs.some((l: any) => l.product_id === createdProductId && l.stock_after === 45));
    });

    // 5. Quantity-Slab Cart Pricing & Image Upload Security
    await test('Quantity-slab cart pricing calculation & Admin image upload SSRF/SVG protection', async () => {
      // Quantity 1 -> ₹50, Quantity 2 -> ₹45/kg = ₹90, Quantity 5 -> ₹40/kg = ₹200
      const q2Res = await fetch(`${baseUrl}/api/pricing/calculate-cart`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ product_id: createdProductId, quantity: 2 }] })
      });
      const q2Data = await q2Res.json();
      assert.strictEqual(q2Res.status, 200);
      assert.strictEqual(q2Data.all_valid, true);
      assert.strictEqual(q2Data.subtotal, 90);
      assert.strictEqual(q2Data.total_savings, 10);

      const q5Res = await fetch(`${baseUrl}/api/pricing/calculate-cart`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ product_id: createdProductId, quantity: 5 }] })
      });
      const q5Data = await q5Res.json();
      assert.strictEqual(q5Data.subtotal, 200);
      assert.strictEqual(q5Data.total_savings, 50);

      // Customer blocked from admin images
      const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      const custImgRes = await fetch(`${baseUrl}/api/admin/images`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({ image_url: tinyPng })
      });
      assert.strictEqual(custImgRes.status, 403);

      // SVG & loopback SSRF rejected
      const svgRes = await fetch(`${baseUrl}/api/admin/images`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ image_url: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })
      });
      assert.strictEqual(svgRes.status, 400);

      const ssrfRes = await fetch(`${baseUrl}/api/admin/images`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ image_url: 'http://127.0.0.1:8080/internal.png' })
      });
      assert.strictEqual(ssrfRes.status, 400);

      // Valid PNG upload & deduplication
      const up1 = await fetch(`${baseUrl}/api/admin/images`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ image_url: tinyPng })
      });
      assert.strictEqual(up1.status, 201);
      const img1 = await up1.json();
      uploadedImageId = String(img1.id);

      const up2 = await fetch(`${baseUrl}/api/admin/images`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ image_url: tinyPng })
      });
      assert.strictEqual(up2.status, 200);
      const img2 = await up2.json();
      assert.strictEqual(img2.deduplicated, true);
      assert.strictEqual(String(img2.id), uploadedImageId, 'Identical image hash must deduplicate');
    });

    // 6. Dark-Store Delivery Settings, Slabs Quote, Radius Check & Delivery Slots
    await test('Dark-store delivery settings, fee slabs quote, radius enforcement & delivery slots CRUD', async () => {
      const origRes = await fetch(`${baseUrl}/api/admin/settings/delivery`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(origRes.status, 200);
      origDeliverySettings = await origRes.json();

      // Configure predictable warehouse coords & per-km fee first to verify dynamic Admin pricing updates
      const perKmSetRes = await fetch(`${baseUrl}/api/admin/settings/delivery`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          warehouse_lat: 20.4839,
          warehouse_lng: 77.4877,
          warehouse_address: 'S Kirana Central Dark Store',
          delivery_pricing_mode: 'per_km',
          base_delivery_fee: 10,
          per_km_rate: 8,
          handling_fee: 5,
          min_order_amount: 50,
          max_delivery_distance_km: 15,
          delivery_slabs: [
            { min_km: 0, max_km: 2, fee: 15, label: '0 - 2 km' },
            { min_km: 2, max_km: 15, fee: 30, label: '2 - 15 km' }
          ],
          delivery_areas: ['Shivaji Chowk', 'Station Road', 'Guru Mandir']
        })
      });
      assert.strictEqual(perKmSetRes.status, 200);
      const perKmPublicRead = await (await fetch(`${baseUrl}/api/settings/delivery`)).json();
      assert.strictEqual(perKmPublicRead.delivery_pricing_mode, 'per_km');
      assert.strictEqual(perKmPublicRead.base_delivery_fee, 10);
      assert.strictEqual(perKmPublicRead.per_km_rate, 8);
      assert.strictEqual((perKmPublicRead as any).free_delivery_threshold, undefined);

      const perKmQuoteRes = await fetch(`${baseUrl}/api/delivery/calculate-fee`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_lat: 20.495, customer_lng: 77.499 })
      });
      assert.strictEqual(perKmQuoteRes.status, 200);
      const perKmQuote = await perKmQuoteRes.json();
      assert.strictEqual(perKmQuote.deliverable, true);
      assert.strictEqual(perKmQuote.delivery_fee, Math.round(10 + perKmQuote.distance_km * 8));

      // Switch to Admin-configured distance slabs and ensure NO automatic free delivery threshold exists
      const updateSetRes = await fetch(`${baseUrl}/api/admin/settings/delivery`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          warehouse_lat: 20.4839,
          warehouse_lng: 77.4877,
          warehouse_address: 'S Kirana Central Dark Store',
          delivery_pricing_mode: 'slabs',
          handling_fee: 5,
          min_order_amount: 50,
          max_delivery_distance_km: 15,
          delivery_slabs: [
            { min_km: 0, max_km: 2, fee: 15, label: '0 - 2 km' },
            { min_km: 2, max_km: 15, fee: 30, label: '2 - 15 km' }
          ],
          delivery_areas: ['Shivaji Chowk', 'Station Road', 'Guru Mandir']
        })
      });
      assert.strictEqual(updateSetRes.status, 200);
      const savedSettings = (await updateSetRes.json()).settings;
      assert.strictEqual((savedSettings as any).free_delivery_threshold, undefined, 'free_delivery_threshold must not exist');

      // Re-fetch persisted delivery settings directly from live Firestore API endpoints
      const slabsAdminRead = await (await fetch(`${baseUrl}/api/admin/settings/delivery`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      })).json();
      assert.strictEqual(slabsAdminRead.delivery_pricing_mode, 'slabs');
      assert.strictEqual(slabsAdminRead.warehouse_address, 'S Kirana Central Dark Store');
      assert.strictEqual(slabsAdminRead.delivery_slabs.length, 2);
      assert.strictEqual(slabsAdminRead.delivery_slabs[0].fee, 15);
      assert.strictEqual((slabsAdminRead as any).free_delivery_threshold, undefined);

      // Quote near warehouse must always apply Admin slab fee (₹15) regardless of order subtotal (₹200, ₹299, ₹499, ₹600)
      for (const testSubtotal of [200, 299, 499, 600]) {
        const quoteRes = await fetch(`${baseUrl}/api/delivery/calculate-fee`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ customer_lat: 20.4841, customer_lng: 77.4879, subtotal: testSubtotal })
        });
        assert.strictEqual(quoteRes.status, 200);
        const quote = await quoteRes.json();
        assert.strictEqual(quote.deliverable, true);
        assert.strictEqual(quote.delivery_fee, 15, `Subtotal ${testSubtotal} must never override Admin slab fee (₹15)`);
        assert.strictEqual(quote.handling_fee, 5);
      }

      // Out-of-radius check (> 15 km away, e.g. Mumbai coords)
      const farQuoteRes = await fetch(`${baseUrl}/api/delivery/calculate-fee`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_lat: 19.076, customer_lng: 72.8777 })
      });
      const farQuote = await farQuoteRes.json();
      assert.strictEqual(farQuote.deliverable, false);

      // Delivery Slots CRUD
      const slotCreateRes = await fetch(`${baseUrl}/api/admin/delivery-slots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          name: `Test Twilight Slot ${suffix}`,
          time_window: '05:00 PM - 07:00 PM',
          max_orders_per_slot: 20
        })
      });
      assert.strictEqual(slotCreateRes.status, 201);
      createdSlotId = (await slotCreateRes.json()).id;

      const slotsListRes = await fetch(`${baseUrl}/api/delivery-slots`);
      assert.strictEqual(slotsListRes.status, 200);
      assert.ok((await slotsListRes.json()).some((s: any) => s.id === createdSlotId));
    });

    // 7. COD Order Placement, Stock Reservation, Insufficient Stock Rollback & Cancellation Restore
    let activeOrderId = 0;
    let activeOrder2Id = 0;
    let activeOrder3Id = 0;

    await test('COD Checkout stock validation, reservation, cancellation stock restore & cross-customer isolation', async () => {
      const prodBefore = await productsRepo.findById(createdProductId);
      const startStock = prodBefore!.stock;

      // Insufficient stock must fail cleanly without altering stock
      const failStockRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({
          items: [{ product_id: createdProductId, quantity: startStock + 500 }],
          delivery_address: 'Station Road, Karanja Lad',
          customer_lat: 20.4841,
          customer_lng: 77.4879
        })
      });
      assert.strictEqual(failStockRes.status, 400);
      assert.strictEqual((await productsRepo.findById(createdProductId))?.stock, startStock);

      // Reject zero/negative quantity orders cleanly (400)
      const negQtyRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({
          payment_mode: 'COD',
          items: [{ product_id: createdProductId, quantity: -2 }],
          delivery_address: 'Station Road, Karanja Lad',
          customer_lat: 20.4841,
          customer_lng: 77.4879
        })
      });
      assert.strictEqual(negQtyRes.status, 400, 'Negative item quantity must return 400');

      // Place Order #A (even with high subtotal >= ₹499 & forged client delivery_fee/total_amount, server must enforce Admin ₹15 fee & DB prices)
      const orderARes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({
          payment_mode: 'COD',
          idempotency_key: `cancel_test_${suffix}`,
          items: [{ product_id: secondProductId, quantity: 2 }], // ₹320 x 2 = ₹640 (> ₹499)
          delivery_address: 'Station Road, Near Court',
          landmark: 'Court Gate',
          pincode: '444105',
          tip_amount: 10,
          delivery_fee: 0,
          total_amount: 1,
          customer_lat: 20.4841,
          customer_lng: 77.4879
        })
      });
      assert.strictEqual(orderARes.status, 201);
      const orderAData = await orderARes.json();
      const orderA = orderAData.order;
      assert.strictEqual(orderA.payment_mode, 'COD');
      assert.strictEqual(orderA.subtotal, 640);
      assert.strictEqual(orderA.delivery_fee, 15, 'Orders >= ₹499 must still charge Admin-configured delivery fee (₹15)');
      assert.strictEqual(orderA.handling_fee, 5);
      assert.strictEqual(orderA.tip_amount, 10);
      assert.strictEqual(orderA.total_amount, 670);

      // Duplicate idempotency_key must return 409 without double deducting stock
      const dupKeyRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({
          payment_mode: 'COD',
          idempotency_key: `cancel_test_${suffix}`,
          items: [{ product_id: secondProductId, quantity: 2 }],
          delivery_address: 'Station Road, Near Court',
          customer_lat: 20.4841,
          customer_lng: 77.4879
        })
      });
      assert.strictEqual(dupKeyRes.status, 409, 'Duplicate idempotency_key must be rejected with 409');

      // Cross-customer order isolation check (read + cancel)
      const c2RegRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: customer2Phone,
          name: 'Priya Kale',
          password: customerPassword,
          address: 'Main Market'
        })
      });
      assert.strictEqual(c2RegRes.status, 201);
      customer2Token = (await c2RegRes.json()).token;

      const c2PeekRes = await fetch(`${baseUrl}/api/orders/${orderA.id}`, {
        headers: { Authorization: `Bearer ${customer2Token}` }
      });
      assert.strictEqual(c2PeekRes.status, 403, 'Other customer cannot read order details');

      const c2CancelRes = await fetch(`${baseUrl}/api/orders/${orderA.id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customer2Token}` },
        body: JSON.stringify({ reason: 'Unauthorized cancel' })
      });
      assert.strictEqual(c2CancelRes.status, 403, 'Other customer cannot cancel order');

      // Cancel Order #A -> restores stock
      const cancelRes = await fetch(`${baseUrl}/api/orders/${orderA.id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({ reason: 'Testing stock restoration' })
      });
      assert.strictEqual(cancelRes.status, 200);
      assert.strictEqual((await productsRepo.findById(secondProductId))?.stock, 20);
      assert.strictEqual((await productsRepo.findById(createdProductId))?.stock, startStock);

      // Place Scheduled Order #1, Order #2, and Order #3 for Delivery Boy / OTP / COD Reconciliation / Failure tests
      const placeOrder = async (keySuffix: string, qty: number, prodId: number) => {
        const res = await fetch(`${baseUrl}/api/orders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customerToken}` },
          body: JSON.stringify({
            payment_mode: 'COD',
            idempotency_key: `${keySuffix}_${suffix}`,
            items: [{ product_id: prodId, quantity: qty }],
            delivery_address: 'Guru Mandir Colony, Near Park',
            landmark: 'Park Gate',
            pincode: '444105',
            delivery_type: 'scheduled',
            scheduled_date: `TestDate-${suffix}`,
            delivery_slot_id: createdSlotId,
            time_slot: '05:00 PM - 07:00 PM',
            customer_lat: 20.4841,
            customer_lng: 77.4879
          })
        });
        assert.strictEqual(res.status, 201);
        return (await res.json()).order;
      };

      activeOrderId = (await placeOrder('deliv1', 2, createdProductId)).id;
      activeOrder2Id = (await placeOrder('deliv2', 1, secondProductId)).id;
      activeOrder3Id = (await placeOrder('fail3', 2, secondProductId)).id;
    });

    // 8. Admin Rider CRUD, Dispatch with 4-digit OTP, Privacy, Brute-force Lock, Verify & COD Reconcile
    await test('Rider CRUD, Admin fee override & OTP dispatch privacy, 5-attempt OTP lock, COD verification & reconciliation', async () => {
      // Admin adds Delivery Boy
      const addRiderRes = await fetch(`${baseUrl}/api/admin/riders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          name: `Vikram Rider ${suffix}`,
          phone: riderPhone,
          password: riderInitialPass,
          address: 'S Kirana Hub'
        })
      });
      assert.strictEqual(addRiderRes.status, 201);
      riderId = (await addRiderRes.json()).id;

      // Admin resets rider password & rider logs in with new password
      const resetRiderRes = await fetch(`${baseUrl}/api/admin/riders/${riderId}/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ new_password: riderResetPass })
      });
      assert.strictEqual(resetRiderRes.status, 200);

      const riderLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: riderPhone, password: riderResetPass })
      });
      assert.strictEqual(riderLoginRes.status, 200);
      const riderLoginData = await riderLoginRes.json();
      assert.strictEqual(riderLoginData.user.role, 'rider');
      riderToken = riderLoginData.token;

      // Rider blocked from admin endpoints
      const riderAdminBlock = await fetch(`${baseUrl}/api/admin/riders`, {
        headers: { Authorization: `Bearer ${riderToken}` }
      });
      assert.strictEqual(riderAdminBlock.status, 403);

      // Dispatching without assigned rider must fail (400)
      const noRiderDispatch = await fetch(`${baseUrl}/api/orders/${activeOrderId}/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({})
      });
      assert.strictEqual(noRiderDispatch.status, 400);

      // Admin overrides delivery fee to ₹10 on Order #1
      const feeRes = await fetch(`${baseUrl}/api/orders/${activeOrderId}/delivery-fee`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ delivery_fee: 10 })
      });
      assert.strictEqual(feeRes.status, 200);
      assert.strictEqual((await feeRes.json()).delivery_fee, 10);

      // Step order #1 to packed -> assign rider -> dispatch with 4-digit OTP
      for (const st of ['confirmed', 'packed']) {
        const sr = await fetch(`${baseUrl}/api/orders/${activeOrderId}/status`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify({ status: st })
        });
        assert.strictEqual(sr.status, 200);
      }

      const assignRes = await fetch(`${baseUrl}/api/orders/${activeOrderId}/assign-rider`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ rider_id: riderId })
      });
      assert.strictEqual(assignRes.status, 200);

      const disp1Res = await fetch(`${baseUrl}/api/orders/${activeOrderId}/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({})
      });
      assert.strictEqual(disp1Res.status, 200);
      const disp1Data = await disp1Res.json();
      assert.strictEqual(disp1Data.order.delivery_otp, undefined, 'Admin dispatch response must NOT expose delivery_otp');

      // Admin GET /api/orders hides delivery_otp; Rider GET /api/rider/assigned-orders hides delivery_otp
      const admOrders = await (await fetch(`${baseUrl}/api/orders`, { headers: { Authorization: `Bearer ${adminToken}` } })).json();
      const admO1 = admOrders.find((o: any) => o.id === activeOrderId);
      assert.strictEqual(admO1.delivery_otp, undefined, 'Admin orders list must hide delivery_otp');

      const riderOrders = await (await fetch(`${baseUrl}/api/rider/assigned-orders`, { headers: { Authorization: `Bearer ${riderToken}` } })).json();
      const riderO1 = riderOrders.find((o: any) => o.id === activeOrderId);
      assert.ok(riderO1, 'Assigned order must appear in Rider portal');
      assert.strictEqual(riderO1.delivery_otp, undefined, 'Rider portal must hide delivery_otp');

      // Customer GET /api/orders/:id MUST reveal 4-digit delivery_otp
      const custO1Res = await fetch(`${baseUrl}/api/orders/${activeOrderId}`, {
        headers: { Authorization: `Bearer ${customerToken}` }
      });
      assert.strictEqual(custO1Res.status, 200);
      const custO1 = await custO1Res.json();
      assert.ok(/^\d{4}$/.test(String(custO1.delivery_otp || '')), 'Customer order detail must expose 4-digit delivery_otp');

      // Verify Rider delivers Order #1 with valid 4-digit OTP
      const verifyOkRes = await fetch(`${baseUrl}/api/rider/orders/${activeOrderId}/verify-otp-deliver`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${riderToken}` },
        body: JSON.stringify({ otp: custO1.delivery_otp })
      });
      assert.strictEqual(verifyOkRes.status, 200);
      const deliveredO1 = (await verifyOkRes.json()).order;
      assert.strictEqual(deliveredO1.status, 'delivered');
      assert.strictEqual(deliveredO1.payment_status, 'paid');
      assert.strictEqual(deliveredO1.cod_collected, true);

      // Verify COD summary reflects cash in hand & Admin COD reconciliation zeroes it
      const codSumBefore = await (await fetch(`${baseUrl}/api/rider/cod-summary`, {
        headers: { Authorization: `Bearer ${riderToken}` }
      })).json();
      assert.strictEqual(codSumBefore.summary.cash_in_hand, deliveredO1.total_amount);

      const pendingCod = await (await fetch(`${baseUrl}/api/admin/cod-pending`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      })).json();
      assert.ok(pendingCod.some((r: any) => r.rider_id === riderId && r.total_cash_pending === deliveredO1.total_amount));

      const reconcileRes = await fetch(`${baseUrl}/api/admin/cod-reconcile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ rider_id: riderId, notes: 'Cash verified at hub' })
      });
      assert.strictEqual(reconcileRes.status, 200);

      const codSumAfter = await (await fetch(`${baseUrl}/api/rider/cod-summary`, {
        headers: { Authorization: `Bearer ${riderToken}` }
      })).json();
      assert.strictEqual(codSumAfter.summary.cash_in_hand, 0, 'Cash in hand must reset to 0 after Admin reconciliation');

      // Order #2: Verify 5-attempt OTP brute-force lockout
      await fetch(`${baseUrl}/api/orders/${activeOrder2Id}/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ rider_id: riderId })
      });
      const custO2 = await (await fetch(`${baseUrl}/api/orders/${activeOrder2Id}`, {
        headers: { Authorization: `Bearer ${customerToken}` }
      })).json();
      const wrongOtp = custO2.delivery_otp === '0000' ? '1111' : '0000';
      for (let i = 0; i < 5; i++) {
        const failOtp = await fetch(`${baseUrl}/api/rider/orders/${activeOrder2Id}/verify-otp-deliver`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${riderToken}` },
          body: JSON.stringify({ otp: wrongOtp })
        });
        assert.strictEqual(failOtp.status, 400);
      }
      const lockedOtp = await fetch(`${baseUrl}/api/rider/orders/${activeOrder2Id}/verify-otp-deliver`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${riderToken}` },
        body: JSON.stringify({ otp: custO2.delivery_otp })
      });
      assert.strictEqual(lockedOtp.status, 400, '6th OTP attempt must stay locked even with valid OTP');

      // Order #3: Rider report delivery failure
      await fetch(`${baseUrl}/api/orders/${activeOrder3Id}/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ rider_id: riderId })
      });
      const reportFailRes = await fetch(`${baseUrl}/api/rider/orders/${activeOrder3Id}/report-failed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${riderToken}` },
        body: JSON.stringify({ reason: 'Customer phone unreachable at gate' })
      });
      assert.strictEqual(reportFailRes.status, 200);
      assert.strictEqual((await reportFailRes.json()).order.failure_reason, 'Customer phone unreachable at gate');
    });

    // 9. Favorites, Reviews Moderation, Complaints & Forgot Password Session Revocation
    await test('Favorites, Reviews moderation, Complaints & Forgot Password JWT invalidation', async () => {
      // Favorites
      const favRes = await fetch(`${baseUrl}/api/favorites/${createdProductId}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${customerToken}` }
      });
      assert.strictEqual((await favRes.json()).is_favorite, true);

      // Reviews
      const revRes = await fetch(`${baseUrl}/api/products/${createdProductId}/reviews`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({ rating: 5, review_text: 'Fresh clean grains from S Kirana!' })
      });
      assert.strictEqual(revRes.status, 201);
      const revId = (await revRes.json()).review.id;

      const modRes = await fetch(`${baseUrl}/api/admin/reviews/${revId}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ status: 'rejected' })
      });
      assert.strictEqual(modRes.status, 200);

      // Complaints
      const compRes = await fetch(`${baseUrl}/api/complaints`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({
          order_id: activeOrderId,
          subject: 'Packaging query',
          description: 'Seal slightly loose on grain packet'
        })
      });
      assert.strictEqual(compRes.status, 201);
      const compId = (await compRes.json()).id;

      const compUpdRes = await fetch(`${baseUrl}/api/admin/complaints/${compId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ status: 'resolved', admin_notes: 'Replaced packet on next trip' })
      });
      assert.strictEqual(compUpdRes.status, 200);

      // Forgot Password + Token Revocation
      const fpRes = await fetch(`${baseUrl}/api/auth/forgot-password-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: customerPhone, notes: 'Reset test' })
      });
      assert.strictEqual(fpRes.status, 200);

      const fpList = await (await fetch(`${baseUrl}/api/admin/password-reset-requests`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      })).json();
      const myReq = fpList.find((r: any) => r.phone === customerPhone);
      assert.ok(myReq);

      const newCustPass = `CustReset@${crypto.randomBytes(4).toString('hex')}9`;
      const resetRes = await fetch(`${baseUrl}/api/admin/reset-user-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ phone: customerPhone, new_password: newCustPass, request_id: myReq.id })
      });
      assert.strictEqual(resetRes.status, 200);

      // Old JWT must now be rejected (token_version incremented)
      const staleRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${customerToken}` }
      });
      assert.strictEqual(staleRes.status, 401, 'Pre-reset JWT must be rejected immediately');

      const newLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: customerPhone, password: newCustPass })
      });
      assert.strictEqual(newLoginRes.status, 200);
      customerToken = (await newLoginRes.json()).token;
      // Admin account must be protected from support password reset
      const adminResetBlockRes = await fetch(`${baseUrl}/api/admin/reset-user-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ phone: adminPhone, new_password: 'AttemptOverwrite!999' })
      });
      assert.strictEqual(adminResetBlockRes.status, 403, 'Support password reset must not overwrite admin accounts');
    });

    // 10. Static Architecture Verification (Zero StoreOwnerDashboard / Sanitized JSON snapshot / Single Dark-Store Only)
    await test('Single dark-store frontend files, sanitized data snapshot & branding invariants verified', async () => {
      assert.strictEqual(
        fs.existsSync(path.resolve(process.cwd(), 'src/components/StoreOwnerDashboard.tsx')),
        false,
        'StoreOwnerDashboard.tsx must not exist in S Kirana'
      );
      const appTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
      assert.ok(appTsx.includes('RiderDashboard') && !appTsx.includes('StoreOwnerDashboard'));
      const snapshotPath = path.resolve(process.cwd(), 'data/fmp_db_state.json');
      if (fs.existsSync(snapshotPath)) {
        const snap = JSON.parse(fs.readFileSync(snapshotPath, 'utf-8'));
        assert.strictEqual((snap.users || []).length, 0, 'data/fmp_db_state.json must contain zero user PII');
        assert.strictEqual((snap.orders || []).length, 0, 'data/fmp_db_state.json must contain zero orders');
      }
    });

    // 11. Stock Cap (5 max), Over-Request Rejection (8 on 5), Failed-Order Rollback & Simultaneous Overselling Guard
    await test('Stock=5 limit, 8-unit rejection, failed multi-item zero-deduction & simultaneous overselling guard', async () => {
      const createTempProd = async (nameSuffix: string, initialStock: number) => {
        const res = await fetch(`${baseUrl}/api/products`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify({
            name: `Stock Race Item ${nameSuffix} ${suffix}`,
            category_id: 1,
            price: 120,
            mrp: 140,
            purchase_cost: 90,
            unit: '1 unit',
            stock: initialStock,
            min_order_qty: 1,
            max_order_qty: 20,
            is_active: true
          })
        });
        assert.strictEqual(res.status, 201);
        return (await res.json()).id as number;
      };

      raceProductAId = await createTempProd('A', 5);
      raceProductBId = await createTempProd('B', 5);

      const submitOrder = (token: string, orderItems: { product_id: number; quantity: number }[], key: string) =>
        fetch(`${baseUrl}/api/orders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            payment_mode: 'COD',
            idempotency_key: `${key}_${suffix}`,
            items: orderItems,
            delivery_address: 'Stock Test Address, Karanja Lad',
            landmark: 'Main Chowk',
            pincode: '444105',
            customer_lat: 20.4841,
            customer_lng: 77.4879
          })
        });

      // 1) Requesting 8 when stock=5 must reject cleanly without changing stock
      const overRes = await submitOrder(customerToken, [{ product_id: raceProductAId, quantity: 8 }], 'over_8_on_5');
      assert.strictEqual(overRes.status, 400, 'Requesting 8 units when stock is 5 must return 400');
      assert.strictEqual((await productsRepo.findById(raceProductAId))?.stock, 5);

      // 2) Failed multi-item order (A=3 valid, B=8 invalid) must NOT deduct stock from A or B
      const failedMultiRes = await submitOrder(
        customerToken,
        [
          { product_id: raceProductAId, quantity: 3 },
          { product_id: raceProductBId, quantity: 8 }
        ],
        'multi_fail_rollback'
      );
      assert.strictEqual(failedMultiRes.status, 400, 'Failed multi-item order must return 400');
      assert.strictEqual((await productsRepo.findById(raceProductAId))?.stock, 5, 'Item A stock must remain 5 on failed order');
      assert.strictEqual((await productsRepo.findById(raceProductBId))?.stock, 5, 'Item B stock must remain 5 on failed order');

      // 3) Requesting exact stock=5 succeeds cleanly and leaves stock=0, then 6th unit fails
      const exactRes = await submitOrder(customerToken, [{ product_id: raceProductAId, quantity: 5 }], 'exact_5_on_5');
      assert.strictEqual(exactRes.status, 201, 'Ordering exact available stock (5) must succeed');
      const exactOrderId = (await exactRes.json()).order.id;
      assert.strictEqual((await productsRepo.findById(raceProductAId))?.stock, 0);

      const postZeroRes = await submitOrder(customer2Token, [{ product_id: raceProductAId, quantity: 1 }], 'after_zero');
      assert.strictEqual(postZeroRes.status, 400, 'Ordering after stock reaches 0 must fail');
      assert.strictEqual((await productsRepo.findById(raceProductAId))?.stock, 0);

      // Cancel exact order -> restores stock to 5
      const cancelExact = await fetch(`${baseUrl}/api/orders/${exactOrderId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({ reason: 'Restore stock to 5 for race check' })
      });
      assert.strictEqual(cancelExact.status, 200);
      assert.strictEqual((await productsRepo.findById(raceProductAId))?.stock, 5);

      // 4) Simultaneous race: 2 concurrent orders of 4 units each on stock=5 (4+4=8 > 5)
      const [simA1, simA2] = await Promise.all([
        submitOrder(customerToken, [{ product_id: raceProductAId, quantity: 4 }], 'sim_a1'),
        submitOrder(customer2Token, [{ product_id: raceProductAId, quantity: 4 }], 'sim_a2')
      ]);
      const statusesA = [simA1.status, simA2.status].sort((a, b) => a - b);
      assert.deepStrictEqual(statusesA, [201, 400], `Expected exactly one 201 and one 400 in 4+4 race, got ${statusesA}`);
      assert.strictEqual((await productsRepo.findById(raceProductAId))?.stock, 1, 'Remaining stock after one 4-unit win must be 1');

      // 5) Simultaneous race: 3 concurrent orders of 2 units each on stock=5 (2+2+2=6 > 5)
      const [simB1, simB2, simB3] = await Promise.all([
        submitOrder(customerToken, [{ product_id: raceProductBId, quantity: 2 }], 'sim_b1'),
        submitOrder(customer2Token, [{ product_id: raceProductBId, quantity: 2 }], 'sim_b2'),
        submitOrder(adminToken, [{ product_id: raceProductBId, quantity: 2 }], 'sim_b3')
      ]);
      const successCountB = [simB1, simB2, simB3].filter(r => r.status === 201).length;
      const failCountB = [simB1, simB2, simB3].filter(r => r.status === 400).length;
      assert.strictEqual(successCountB, 2, `Expected exactly 2 wins out of 3x2-unit race on stock=5, got ${successCountB}`);
      assert.strictEqual(failCountB, 1, `Expected 1 rejection out of 3x2-unit race on stock=5, got ${failCountB}`);
      assert.strictEqual((await productsRepo.findById(raceProductBId))?.stock, 1, 'Remaining stock after 2x2-unit wins must be 1');
    });

    // 12. Structured GPS Address Persistence, Coordinate Separation, Reverse Geocode Validation & PWA Asset Integrity
    await test('Structured address_details & separate lat/lng persistence + reverse-geocode validation + zero ZIP/APK', async () => {
      // Invalid coordinates must be rejected cleanly with HTTP 400
      const badRevRes = await fetch(`${baseUrl}/api/locations/reverse?lat=999&lng=77.48`);
      assert.strictEqual(badRevRes.status, 400, 'Invalid coordinates to /api/locations/reverse must return 400');

      const sampleDetails = {
        house_number: 'Flat 204',
        street: 'Station Road',
        locality: 'Teachers Colony',
        landmark: 'Near Water Tank',
        village: '',
        city: 'Karanja Lad',
        district: 'Washim',
        state: 'Maharashtra',
        pincode: '444105',
        country: 'India'
      };

      // Profile save preserves structured address_details + separate lat/lng
      const profUpdRes = await fetch(`${baseUrl}/api/auth/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({
          name: 'Structured Test Customer',
          address: 'Flat 204, Station Road, Teachers Colony, Karanja Lad, Washim, Maharashtra 444105, India',
          landmark: 'Near Water Tank',
          city: 'Karanja Lad',
          pincode: '444105',
          address_details: sampleDetails,
          lat: 20.4841,
          lng: 77.4879
        })
      });
      assert.strictEqual(profUpdRes.status, 200);
      const profData = await profUpdRes.json();
      assert.strictEqual(profData.user.address_details?.house_number, 'Flat 204');
      assert.strictEqual(profData.user.address_details?.district, 'Washim');
      assert.strictEqual(profData.user.address_details?.country, 'India');
      assert.strictEqual(profData.user.lat, 20.4841);
      assert.strictEqual(profData.user.lng, 77.4879);

      // Saved Address persists structured address_details + separate lat/lng
      const saveAddrRes = await fetch(`${baseUrl}/api/addresses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({
          label: 'Home',
          recipient_name: 'Structured Test Customer',
          phone: customerPhone,
          address: 'Flat 204, Station Road, Teachers Colony, Karanja Lad, Washim, Maharashtra 444105, India',
          landmark: 'Near Water Tank',
          pincode: '444105',
          address_details: sampleDetails,
          lat: 20.4841,
          lng: 77.4879,
          is_default: true
        })
      });
      assert.strictEqual(saveAddrRes.status, 201);
      const savedAddr = await saveAddrRes.json();
      assert.strictEqual(savedAddr.address_details?.street, 'Station Road');
      assert.strictEqual(savedAddr.address_details?.pincode, '444105');
      assert.strictEqual(savedAddr.lat, 20.4841);
      assert.strictEqual(savedAddr.lng, 77.4879);

      // Order persists structured address_details + separate coordinates
      const structOrderRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({
          payment_mode: 'COD',
          idempotency_key: `struct_addr_${suffix}`,
          items: [{ product_id: raceProductAId, quantity: 1 }],
          delivery_address: 'Flat 204, Station Road, Teachers Colony, Karanja Lad, Washim, Maharashtra 444105, India',
          landmark: 'Near Water Tank',
          pincode: '444105',
          address_details: sampleDetails,
          customer_lat: 20.4841,
          customer_lng: 77.4879
        })
      });
      assert.strictEqual(structOrderRes.status, 201);
      const structOrder = (await structOrderRes.json()).order;
      assert.strictEqual(structOrder.address_details?.house_number, 'Flat 204');
      assert.strictEqual(structOrder.address_details?.country, 'India');
      assert.strictEqual(structOrder.customer_lat, 20.4841);
      assert.strictEqual(structOrder.customer_lng, 77.4879);

      // Verify zero .zip or .apk files exist in public/
      const publicDir = path.resolve(process.cwd(), 'public');
      const walkPublic = (dir: string): string[] => {
        if (!fs.existsSync(dir)) return [];
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        return entries.flatMap(e => {
          const full = path.join(dir, e.name);
          return e.isDirectory() ? walkPublic(full) : [full];
        });
      };
      const publicFiles = walkPublic(publicDir);
      assert.strictEqual(
        publicFiles.some(f => f.endsWith('.zip') || f.endsWith('.apk')),
        false,
        'public/ must never ship any .zip or .apk download file'
      );
    });
  } finally {
    // Cleanup synthetic test records/settings so existing database stays clean
    try {
      if (origDeliverySettings && adminToken) {
        await fetch(`${baseUrl}/api/admin/settings/delivery`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify(origDeliverySettings)
        });
      }
      if (createdSlotId && adminToken) {
        await fetch(`${baseUrl}/api/admin/delivery-slots/${createdSlotId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${adminToken}` }
        });
      }
      if (createdProductId && adminToken) {
        await fetch(`${baseUrl}/api/products/${createdProductId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${adminToken}` }
        });
      }
      if (secondProductId && adminToken) {
        await fetch(`${baseUrl}/api/products/${secondProductId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${adminToken}` }
        });
      }
      if (raceProductAId && adminToken) {
        await fetch(`${baseUrl}/api/products/${raceProductAId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${adminToken}` }
        });
      }
      if (raceProductBId && adminToken) {
        await fetch(`${baseUrl}/api/products/${raceProductBId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${adminToken}` }
        });
      }
      if (uploadedImageId && adminToken) {
        await fetch(`${baseUrl}/api/admin/images/${encodeURIComponent(uploadedImageId)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${adminToken}` }
        });
      }
      if (adminUserId) {
        await usersRepo.update(adminUserId, { is_active: false });
      }
    } catch {}
    server.close();
  }

  console.log('\n======================================================');
  console.log(`📊 Test Summary: ${testsPassed} Passed, ${testsFailed} Failed`);
  console.log('======================================================\n');

  if (testsFailed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

main().catch(err => {
  console.error('Fatal Test Error:', err);
  process.exit(1);
});
