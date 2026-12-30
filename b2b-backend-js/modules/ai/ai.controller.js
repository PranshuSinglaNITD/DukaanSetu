import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { MemorySaver } from '@langchain/langgraph';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import prisma from '../../utils/db.js';
import { getLiveWeather } from '../../utils/weatherService.js';
import { getLiveMandiPrices } from '../../utils/mandiService.js';
import {
  fetchMarketplaceMetrics,
  fetchBuyerDemandsMetrics,
} from '../../utils/marketService.js';

const chatRequestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty.')
    .max(1000, 'Message is too long (max 1000 characters).'),
  reset: z.boolean().optional(),
});

// Bounded ephemeral session manager to prevent MemorySaver RAM & token bloat on free-tier hosting
const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes idle expiry
const MAX_TURNS_PER_THREAD = 10;
const MAX_ACTIVE_THREADS = 200;

let memory = new MemorySaver();
const userSessions = new Map();

const getOrRotateThreadId = (userId, forceReset = false) => {
  const now = Date.now();

  if (userSessions.size > MAX_ACTIVE_THREADS) {
    memory = new MemorySaver();
    userSessions.clear();
  }

  const existing = userSessions.get(userId);
  const expired =
    !existing ||
    forceReset ||
    now - existing.lastActive > SESSION_TTL_MS ||
    existing.turns >= MAX_TURNS_PER_THREAD;

  if (expired) {
    const fresh = {
      threadId: `${userId}:${now}`,
      turns: 1,
      lastActive: now,
    };
    userSessions.set(userId, fresh);
    return fresh.threadId;
  }

  existing.turns += 1;
  existing.lastActive = now;
  return existing.threadId;
};

const extractReplyText = (content) => {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .join('')
      .trim();
  }
  return '';
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export const handleAIChat = async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      console.error('CRITICAL ERROR: GEMINI_API_KEY is missing.');
      return res.status(503).json({ error: 'AI Business Partner is currently offline.' });
    }

    const { message, reset } = chatRequestSchema.parse(req.body);
    const userId = req.user.userId;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, city: true, name: true, businessName: true },
    });

    if (!user) {
      return res.status(404).json({ error: 'User profile not found.' });
    }

    const { role, city, name, businessName } = user;

    // ─── 1. WAREHOUSE INVENTORY TOOL ───
    const checkInventoryTool = tool(
      async () => {
        try {
          const inventory = await prisma.inventory.findMany({
            where: { userId, quantity: { gt: 0 } },
            select: {
              name: true,
              quantity: true,
              unit: true,
              buyPrice: true,
              expiryDate: true,
            },
            orderBy: { quantity: 'asc' },
            take: 25,
          });
          return JSON.stringify(
            inventory.length ? inventory : { message: 'Offline shop/warehouse inventory is empty.' }
          );
        } catch (err) {
          console.error('check_inventory error:', err);
          return JSON.stringify({ error: 'Unable to read inventory right now.' });
        }
      },
      {
        name: 'check_inventory',
        description:
          "Fetches the user's live warehouse stock levels, purchase prices, and expiry dates.",
        schema: z.object({}),
      }
    );

    // ─── 2. DIGITAL KHATA & CREDIT EXPOSURE TOOL ───
    const checkKhataTool = tool(
      async () => {
        try {
          const nowMs = Date.now();
          const [receivableAccounts, payableAccounts] = await Promise.all([
            prisma.creditAccount.findMany({
              where: { wholesalerId: userId },
              include: {
                retailer: { select: { name: true, businessName: true, city: true } },
                invoices: {
                  where: { status: { in: ['PROVISIONAL', 'OPEN', 'PARTIALLY_PAID', 'DISPUTED'] } },
                  select: { totalPaise: true, paidPaise: true, status: true, dueDate: true },
                },
              },
              take: 25,
            }),
            prisma.creditAccount.findMany({
              where: { retailerId: userId },
              include: {
                wholesaler: { select: { name: true, businessName: true, city: true } },
                invoices: {
                  where: { status: { in: ['PROVISIONAL', 'OPEN', 'PARTIALLY_PAID', 'DISPUTED'] } },
                  select: { totalPaise: true, paidPaise: true, status: true, dueDate: true },
                },
              },
              take: 25,
            }),
          ]);

          const summarizeSide = (accounts, partyKey) => {
            let totalBalance = 0;
            let totalOverdue = 0;
            const parties = accounts
              .map((acc) => {
                const balance = round2(Math.max(0, Number(acc.cachedBalancePaise || 0)) / 100);
                const limit =
                  acc.creditLimitPaise !== undefined && acc.creditLimitPaise !== null
                    ? round2(Number(acc.creditLimitPaise) / 100)
                    : null;
                let overdue = 0;
                for (const inv of acc.invoices || []) {
                  const unpaid = Math.max(0, Number(inv.totalPaise || 0) - Number(inv.paidPaise || 0));
                  if (unpaid > 0 && inv.dueDate && new Date(inv.dueDate).getTime() < nowMs) {
                    overdue += unpaid / 100;
                  }
                }
                overdue = round2(overdue);
                totalBalance += balance;
                totalOverdue += overdue;

                const party = acc[partyKey];
                return {
                  partyName: party?.businessName || party?.name || 'Counterparty',
                  city: party?.city || null,
                  balanceINR: balance,
                  overdueINR: overdue,
                  creditLimitINR: limit,
                  openInvoices: (acc.invoices || []).length,
                };
              })
              .filter((p) => p.balanceINR > 0 || p.openInvoices > 0)
              .sort((a, b) => b.overdueINR - a.overdueINR || b.balanceINR - a.balanceINR)
              .slice(0, 10);

            return {
              totalINR: round2(totalBalance),
              overdueINR: round2(totalOverdue),
              topParties: parties,
            };
          };

          return JSON.stringify({
            toReceive: summarizeSide(receivableAccounts, 'retailer'),
            toPay: summarizeSide(payableAccounts, 'wholesaler'),
          });
        } catch (err) {
          console.error('check_khata_and_credit error:', err);
          return JSON.stringify({ error: 'Unable to fetch Digital Khata exposure right now.' });
        }
      },
      {
        name: 'check_khata_and_credit',
        description:
          'Fetches live Digital Khata balances: money to receive, money to pay, overdue invoices, and top counterparties by exposure.',
        schema: z.object({}),
      }
    );

    // ─── 3. ACTIVE DISPATCHES, CREDIT HOLDS & WEIGHBRIDGE TOOL ───
    const checkActiveOpsTool = tool(
      async () => {
        try {
          const activeShipments = await prisma.shipment.findMany({
            where: {
              OR: [{ sellerId: userId }, { buyerId: userId }],
              status: { in: ['PENDING', 'CREDIT_HOLD', 'IN_TRANSIT', 'WEIGHBRIDGE_CHECK'] },
            },
            select: {
              id: true,
              sellerId: true,
              status: true,
              quantity: true,
              agreedPricePaise: true,
              transportCost: true,
              vehicleNumber: true,
              creditHoldReason: true,
              lastUpdated: true,
              product: { select: { name: true, unit: true } },
              buyer: { select: { name: true, businessName: true } },
              seller: { select: { name: true, businessName: true } },
            },
            orderBy: { lastUpdated: 'desc' },
            take: 15,
          });

          if (!activeShipments.length) {
            return JSON.stringify({
              message: 'No pending dispatches, credit holds, or in-transit trucks right now.',
            });
          }

          const formatted = activeShipments.map((sh) => {
            const isSeller = sh.sellerId === userId;
            const party = isSeller ? sh.buyer : sh.seller;
            const valueINR = round2(
              Number(sh.agreedPricePaise || 0) / 100 + (Number(sh.transportCost) || 0)
            );
            return {
              direction: isSeller ? 'OUTBOUND_SALE' : 'INBOUND_PURCHASE',
              status: sh.status,
              commodity: sh.product?.name || 'Lot',
              quantity: `${sh.quantity} ${sh.product?.unit || 'KG'}`,
              counterparty: party?.businessName || party?.name || 'Partner',
              estimatedValueINR: valueINR,
              vehicleNumber: sh.vehicleNumber || null,
              holdReason: sh.creditHoldReason || null,
            };
          });

          return JSON.stringify(formatted);
        } catch (err) {
          console.error('check_active_operations error:', err);
          return JSON.stringify({ error: 'Unable to fetch active shipments right now.' });
        }
      },
      {
        name: 'check_active_operations',
        description:
          'Fetches currently open shipments: pending dispatches, credit-held orders, trucks in transit, and weighbridge checks.',
        schema: z.object({}),
      }
    );

    // ─── 4. COMPLETED TRADES TOOL (NEGOTIATED / INVOICE VALUES) ───
    const checkSalesTool = tool(
      async (args) => {
        try {
          const side = args.side || (role === 'RETAILER' ? 'PURCHASES' : role === 'FARMER' ? 'SALES' : 'ALL');
          const queryCondition =
            side === 'PURCHASES'
              ? { buyerId: userId }
              : side === 'SALES'
                ? { sellerId: userId }
                : { OR: [{ sellerId: userId }, { buyerId: userId }] };

          const transactions = await prisma.shipment.findMany({
            where: { ...queryCondition, status: 'DELIVERED' },
            select: {
              sellerId: true,
              quantity: true,
              agreedPricePaise: true,
              transportCost: true,
              lastUpdated: true,
              product: { select: { name: true, unit: true } },
              buyer: { select: { name: true, businessName: true } },
              seller: { select: { name: true, businessName: true } },
              invoice: { select: { totalPaise: true, paidPaise: true, status: true } },
            },
            take: 10,
            orderBy: { lastUpdated: 'desc' },
          });

          if (!transactions.length) {
            return JSON.stringify({ message: 'No completed delivered shipments found.' });
          }

          const formatted = transactions.map((t) => {
            const isSale = t.sellerId === userId;
            const party = isSale ? t.buyer : t.seller;
            const finalTotalINR = t.invoice
              ? round2(Number(t.invoice.totalPaise || 0) / 100)
              : round2(Number(t.agreedPricePaise || 0) / 100 + (Number(t.transportCost) || 0));

            return {
              type: isSale ? 'SALE' : 'PURCHASE',
              commodity: t.product?.name || 'Lot',
              quantity: `${t.quantity} ${t.product?.unit || 'KG'}`,
              counterparty: party?.businessName || party?.name || 'Partner',
              finalTotalINR,
              transportCostINR: round2(t.transportCost || 0),
              invoiceStatus: t.invoice?.status || 'DELIVERED',
              date: t.lastUpdated,
            };
          });

          return JSON.stringify(formatted);
        } catch (err) {
          console.error('check_recent_transactions error:', err);
          return JSON.stringify({ error: 'Unable to fetch completed trade history right now.' });
        }
      },
      {
        name: 'check_recent_transactions',
        description:
          'Fetches recent DELIVERED B2B shipments with negotiated invoice totals, payment status, and transport costs.',
        schema: z.object({
          side: z
            .enum(['SALES', 'PURCHASES', 'ALL'])
            .optional()
            .describe('Filter by SALES, PURCHASES, or ALL.'),
        }),
      }
    );

    // ─── 5. BUYER DEMANDS TOOL (NOW ACTUALLY REGISTERED) ───
    const checkBuyerDemandsTool = tool(
      async (args) => {
        try {
          const demands = await fetchBuyerDemandsMetrics(args.commodity, city, userId);

          if (!demands || demands.length === 0) {
            return JSON.stringify({
              message: `No active buyer demands found for ${args.commodity || 'any crops'} right now.`,
            });
          }

          const formattedDemands = demands.slice(0, 10).map((d) => ({
            buyerName: d.buyer?.businessName || d.buyer?.name || 'Unknown Buyer',
            location: d.buyer?.city || 'Unknown City',
            commodityRequested: d.commodity,
            quantityNeeded: d.quantity,
            targetPriceINR: d.targetPrice ?? 'Negotiable',
            proximityStatus:
              city && d.buyer?.city?.toLowerCase() === city.toLowerCase()
                ? 'Local (Same City)'
                : 'Outstation',
          }));

          return JSON.stringify(formattedDemands);
        } catch (error) {
          console.error('check_buyer_demands error:', error);
          return JSON.stringify({ error: 'Failed to fetch buyer demands.' });
        }
      },
      {
        name: 'check_buyer_demands',
        description:
          'Searches active procurement requests from buyers, sorted from closest city to farthest.',
        schema: z.object({
          commodity: z
            .string()
            .optional()
            .describe("Crop name to check buyer demand for (e.g., 'Wheat')."),
        }),
      }
    );

    // ─── 6. LOCAL WEATHER TOOL ───
    const localWeatherTool = tool(
      async () => {
        try {
          if (!city) return JSON.stringify({ error: 'User city is not configured in profile.' });
          const weatherData = await getLiveWeather(city);
          return JSON.stringify(
            weatherData || { error: `Weather service returned no data for ${city}.` }
          );
        } catch (err) {
          console.error('get_local_weather_forecast error:', err);
          return JSON.stringify({ error: 'Live weather service is temporarily unreachable.' });
        }
      },
      {
        name: 'get_local_weather_forecast',
        description: "Fetches live weather and alerts for the user's configured district.",
        schema: z.object({}),
      }
    );

    // ─── 7. MANDI PRICES TOOL ───
    const mandiPricesTool = tool(
      async (args) => {
        try {
          const targetCity = args.city || city;
          if (!targetCity) return JSON.stringify({ error: 'No city or district provided.' });
          const prices = await getLiveMandiPrices(targetCity, args.commodity);
          return JSON.stringify(
            prices || { message: `No official mandi rate listings found for ${targetCity}.` }
          );
        } catch (err) {
          console.error('get_current_mandi_prices error:', err);
          return JSON.stringify({ error: 'Mandi price feed is temporarily unreachable.' });
        }
      },
      {
        name: 'get_current_mandi_prices',
        description: 'Fetches live daily commodity prices from agricultural markets.',
        schema: z.object({
          city: z.string().optional().describe('Specific city or district name.'),
          commodity: z.string().optional().describe("Crop name like 'Wheat', 'Rice', 'Onion'."),
        }),
      }
    );

    // ─── 8. INTERNAL MARKETPLACE TOOL (UNRESERVED STOCK) ───
    const internalMarketTool = tool(
      async (args) => {
        try {
          const targetCity = args.city || city;
          const products = await fetchMarketplaceMetrics(args.commodity, targetCity, userId);

          if (!products || products.length === 0) {
            return JSON.stringify({
              message: `No active DukaanSetu listings found for ${args.commodity || 'items'} in ${targetCity || 'your region'}.`,
            });
          }

          const formattedListings = products.slice(0, 10).map((p) => {
            const freeStock =
              p.availableStock !== undefined
                ? Number(p.availableStock)
                : Math.max(0, Number(p.stock || 0) - Number(p.reservedStock || 0));
            return {
              productName: p.name,
              askingPriceINR: p.price,
              unit: p.unit || 'KG',
              availableStock: freeStock,
              aiGrade: p.aiQualityReport?.mandi_grade || p.aiQualityReport?.grade || null,
              sellerName: p.seller?.businessName || p.seller?.name || 'Verified Seller',
              location: p.seller?.city || 'Unknown',
            };
          });

          return JSON.stringify(formattedListings);
        } catch (err) {
          console.error('search_internal_marketplace error:', err);
          return JSON.stringify({ error: 'Unable to search internal marketplace listings.' });
        }
      },
      {
        name: 'search_internal_marketplace',
        description:
          'Searches live DukaanSetu B2B listings for available unreserved stock, asking prices, and AI quality grades.',
        schema: z.object({
          city: z.string().optional().describe('Specific city or district name.'),
          commodity: z.string().optional().describe('Crop or commodity name.'),
        }),
      }
    );

    // ─── ROLE-SPECIFIC SYSTEM INSTRUCTIONS ───
    let roleSpecificPrompt = '';
    if (role === 'FARMER') {
      roleSpecificPrompt = `ROLE FOCUS: Producer & Mandi Selling Partner.
TACTICAL RULES:
1. Run 'get_current_mandi_prices' before advising on crop selling rates.
2. Run 'check_buyer_demands' when asked what buyers want or where to sell.
3. Run 'check_khata_and_credit' or 'check_active_operations' when asked about pending collections, dispatches, or holds.
4. For general agronomy questions (sowing, fertilizer, storage moisture, pest control), use standard scientifically verified agricultural best practices and note that it is general agronomic guidance.`;
    } else if (role === 'WHOLESALER') {
      roleSpecificPrompt = `ROLE FOCUS: District Wholesale & Working-Capital Strategist.
TACTICAL RULES:
1. Use 'check_khata_and_credit' when asked about udhaar, receivables, overdue buyers, or payables.
2. Use 'check_active_operations' for trucks in transit, credit-held orders, and weighbridge claims.
3. Use 'check_buyer_demands' to match stock to buyers, and compare 'get_current_mandi_prices' against 'search_internal_marketplace' to spot price spreads.
4. Use 'check_inventory' to check warehouse stock levels and expiry dates.`;
    } else {
      roleSpecificPrompt = `ROLE FOCUS: Retail Procurement & Payables Officer.
TACTICAL RULES:
1. Use 'check_inventory' to check low stock or upcoming expiries.
2. Use 'search_internal_marketplace' to compare nearby supplier prices, grades, and free stock.
3. Use 'check_khata_and_credit' and 'check_active_operations' to track supplier dues, credit holds, and inbound trucks.`;
    }

    const systemPrompt = `You are MandiBrain, the operational B2B assistant inside DukaanSetu.
Account: "${businessName || name}" (User: "${name}") | District/City: "${city || 'Not set'}" | Role: "${role}"

${roleSpecificPrompt}

STRICT GROUNDING RULES:
1. NEVER invent or guess live prices, stock counts, weather, Khata balances, credit holds, or buyer demands. Pull them exclusively from your tools.
2. If a tool returns an error or empty data, state that clearly instead of estimating.
3. Format currency in INR (₹) using Indian numbering. Keep responses concise, structured, and actionable for a busy trader on mobile.`;

    const tools = [
      checkInventoryTool,
      checkKhataTool,
      checkActiveOpsTool,
      checkSalesTool,
      checkBuyerDemandsTool,
      localWeatherTool,
      mandiPricesTool,
      internalMarketTool,
    ];

    const llm = new ChatGoogleGenerativeAI({
      model: 'gemini-2.5-flash',
      apiKey: process.env.GEMINI_API_KEY,
      temperature: 0.1,
    });

    const agent = createReactAgent({
      llm,
      tools,
      checkpointSaver: memory,
      stateModifier: systemPrompt,
    });

    const threadId = getOrRotateThreadId(userId, Boolean(reset));

    const result = await agent.invoke(
      { messages: [{ role: 'user', content: message }] },
      {
        configurable: { thread_id: threadId },
        recursionLimit: 8,
      }
    );

    const lastMessage = result?.messages?.[result.messages.length - 1];
    const reply =
      extractReplyText(lastMessage?.content) ||
      'I could not generate a response for that query. Please try rephrasing.';

    return res.status(200).json({
      status: 'success',
      reply,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({
        error: error.issues[0]?.message || 'Invalid chat request.',
      });
    }

    const status = error?.status || error?.response?.status;
    if (status === 429 || String(error?.message || '').includes('429')) {
      return res.status(429).json({
        error: 'MandiBrain is temporarily busy (rate limit reached). Please try again in a minute.',
      });
    }

    console.error('Dynamic LangGraph Agent Execution Failure:', error);
    return res.status(500).json({
      error: 'Failed to communicate with your AI Business Partner.',
    });
  }
};