"""Generates SQL for the eight 2027 Global Trade Travel trips (6 Canton Fair phases + 2 summer trips).
Usage: python3 scripts/trips-2027.py > /tmp/trips-2027.sql
"""
import json
from datetime import date, timedelta

def q(s):
    return "NULL" if s is None else "'" + str(s).replace("'", "''") + "'"

def d(y, m, dd):
    return date(y, m, dd)

def fmt(x):
    return x.strftime("%b %-d")

# ---------- shared content ----------
MARKETS = {
    "huaqiangbei": ("Huaqiangbei Electronics Market (Shenzhen)",
        "About one square kilometer of buildings packed with electronics stalls. Source components, phone accessories, chargers, earbuds, smart gadgets, drones, LED lighting, repair parts and tools, plus finished devices. Great for samples, research and small-batch buys, and for finding the factories behind the products."),
    "shiling": ("Shiling Leather Town (Huadu, Guangzhou)",
        "China's leather goods capital, with thousands of factories making handbags, backpacks, wallets, belts and luggage, plus raw leather, hardware and zippers if you make your own. Closer to the factories than the downtown Sanyuanli and Guihuagang bag markets, and usually cheaper."),
    "lecong": ("Lecong Furniture City (Shunde, Foshan)",
        "The world's largest furniture market cluster: a strip of malls running several kilometers, about 25 km from Guangzhou. Sofas, beds, dining sets, office and hotel furniture, lighting and decor, from budget to designer. Nearby Longjiang is where many of the factories are, so you can check quality at the source."),
    "clothing": ("Guangzhou Clothing Markets (Shahe, Shisanhang, Baima, Liuhua)",
        "The core apparel wholesale districts. Shahe is budget basics at high volume, Shisanhang is trendy fast-fashion womenswear and kids' clothes, Baima is the higher-end, brand-quality tier, and Liuhua is a large mixed market. Many stalls sell 5–10 pieces per style, so it works well for small retailers testing designs."),
    "canton": ("Canton Fair (Pazhou, Guangzhou)",
        "China's biggest trade fair and the best single stop to meet factories and exporters across almost every category. Phase 1 covers electronics and appliances, phase 2 home goods, building materials, furniture and kitchenware, and phase 3 fashion, personal care, toys and gifts. You deal directly with manufacturers: real minimum orders, factory pricing."),
}

PHASES = {
    1: ("Electronics & Appliances", "Consumer electronics, household appliances, lighting, electrical and electronic products, vehicles and parts, machinery, hardware and tools, and new energy products.", "Electronics • Appliances • Lighting"),
    2: ("Home, Furniture & Building Materials", "Home decor, furniture, kitchenware and tableware, gifts and household items, garden products, and building and decoration materials.", "Home goods • Furniture • Building materials"),
    3: ("Fashion, Personal Care, Toys & Gifts", "Garments and textiles, shoes, bags and fashion accessories, toys, baby and kids' products, personal care, office supplies, and health and recreation products.", "Fashion • Toys • Personal care"),
}

INCLUDED_BASE = [
    "14 nights of hotel accommodation (shared or single room)",
    "Daily hotel breakfast",
    "Group dinners on days we make it back to the hotel in time",
    "Airport pickup on arrival and drop-off on departure",
    "Group ground transportation on market, fair and factory days",
    "High-speed train between Guangzhou and Shenzhen",
    "Transfers to Foshan for Lecong Furniture City",
]
EXCLUDED_BASE = [
    "International flights (add our Flight service when you book)",
    "China visa (add our Visa Services when you book)",
    "Lunches and meals not listed as included",
    "Product purchases, samples, shipping and customs duties",
    "Travel insurance",
    "Personal expenses",
]
HOTEL = ("14 nights in comfortable hotels close to each day's activities: Guangzhou (near the markets and the Pazhou exhibition area) "
         "and Shenzhen (near Huaqiangbei). Choose a shared room (two travelers of the same group share) or a single room (your own room). "
         "Daily breakfast is served at the hotel.")
TRANSPORT = ("We pick you up at the airport when you arrive and take you back when you leave. On market, fair and factory days the group travels "
             "together by private transport. Between Guangzhou and Shenzhen we take the high-speed train (about 30–45 minutes), "
             "and we drive to Foshan for Lecong Furniture City.")
TIPS = ("Before you go: set up Alipay or WeChat Pay (cash is barely used), bring a passport valid for at least 6 months, "
        "and plan to test samples before paying for a bulk order. A freight forwarder can combine purchases from several markets into one shipment — "
        "we'll help you meet one during the trip.")

def sourcing_paragraph(keys):
    return "\n\n".join(f"{MARKETS[k][0]} — {MARKETS[k][1]}" for k in keys)

def trip_canton(season, phase, start, fair_start, fair_end, image, sort):
    pname, pdesc, ptags = PHASES[phase]
    end = start + timedelta(days=14)
    sess = "141st" if season == "Spring" else "142nd"
    slug = f"{season.lower()}-canton-fair-2027-phase-{phase}"
    title = f"{season} Canton Fair 2027 — Phase {phase}: {pname}"
    days = []
    def day(n, t, b): days.append({"day": f"Day {n} · {fmt(start + timedelta(days=n-1))}", "title": t, "body": b})
    day(1, "Arrive in Guangzhou", "Airport pickup and hotel check-in. Rest after the flight.")
    day(2, "Orientation & first market", "Trip briefing, set up payments and a local SIM, Canton Fair badge pickup, and a first walk through Liuhua clothing market. Welcome dinner.")
    for i in range(5):
        day(3 + i, f"Canton Fair Phase {phase} — day {i+1}", f"Full day at the Canton Fair Complex in Pazhou. {pdesc.split('.')[0]}." if i == 0 else
            ("Meet exhibitors, compare suppliers and collect quotes." if i < 4 else "Final fair day: follow up with your shortlisted suppliers and confirm samples."))
    day(8, "Guangzhou clothing markets", "Early start at Shahe (opens very early), then Shisanhang for trend fashion and kids' wear, and Baima for brand-quality apparel.")
    day(9, "Shiling Leather Town", "Bags, backpacks, wallets, belts and luggage direct from the factory district in Huadu, plus the Sanyuanli bag market on the way back.")
    day(10, "Lecong Furniture City (Foshan)", "Kilometers of furniture, lighting and decor showrooms. Compare styles and price tiers.")
    day(11, "Longjiang furniture factories", "Visit factories behind the showrooms to check quality at the source.")
    day(12, "Train to Shenzhen · Huaqiangbei", "High-speed train to Shenzhen, hotel check-in, and an afternoon at Huaqiangbei Electronics Market.")
    day(13, "Huaqiangbei & factory visit", "Morning at Huaqiangbei for components, accessories and gadgets; afternoon factory visit.")
    day(14, "Supplier follow-up & shipping", "Revisit your best suppliers, check samples, and meet a freight forwarder to set up shipping. Farewell dinner.")
    day(15, "Depart", "Airport drop-off.")
    overview = (
        f"A 15-day business and sourcing trip built around Phase {phase} of the {sess} Canton Fair ({fmt(fair_start)}–{fmt(fair_end)}, 2027), "
        f"followed by Guangzhou's biggest wholesale markets, Foshan's furniture capital and Shenzhen's electronics district.\n\n"
        f"Phase {phase} focuses on {pname.lower()}: {pdesc}\n\n"
        "Where we go and what you can source:\n\n" + sourcing_paragraph(["canton", "clothing", "shiling", "lecong", "huaqiangbei"]) + "\n\n" + TIPS
    )
    included = INCLUDED_BASE + [f"Five days at the Canton Fair, Phase {phase} ({fmt(fair_start)}–{fmt(fair_end)})", "Help registering for your Canton Fair buyer badge"]
    policies = (f"Online booking closes 60 days before departure. Canton Fair dates are set by the organizer; 2027 dates shown are the latest published "
                f"and should be confirmed on cantonfair.org.cn. If the organizer changes them, we adjust the itinerary. Market visits may be reordered for weather or holidays.")
    return dict(slug=slug, title=title, season=f"{season} 2027 · Phase {phase}", location="Guangzhou · Foshan · Shenzhen",
        start_date=start.isoformat(), end_date=end.isoformat(),
        summary=f"15 days: Canton Fair Phase {phase} ({pname.lower()}) plus Guangzhou's wholesale markets, Lecong furniture and Shenzhen's Huaqiangbei.",
        tags=f"Canton Fair • {ptags}", overview=overview, itinerary=json.dumps(days), included=json.dumps(included), excluded=json.dumps(EXCLUDED_BASE),
        hotel=HOTEL, transportation=TRANSPORT, policies=policies, image=image, sort=sort)

def trip_summer_july(sort):
    start = d(2027, 7, 1); end = start + timedelta(days=14)
    days = []
    def day(n, t, b): days.append({"day": f"Day {n} · {fmt(start + timedelta(days=n-1))}", "title": t, "body": b})
    day(1, "Arrive in Guangzhou", "Airport pickup and hotel check-in.")
    day(2, "Orientation & Liuhua market", "Trip briefing, payments and SIM setup, then Liuhua clothing market. Welcome dinner.")
    day(3, "Shahe & Shisanhang", "Early start at Shahe for budget basics, then Shisanhang for trend fashion and kids' wear.")
    day(4, "Baima & Zhanxi Road", "Brand-quality apparel at Baima, then watches and accessories on Zhanxi Road.")
    day(5, "Shiling Leather Town", "Bags, wallets, belts and luggage direct from the Huadu factory district.")
    day(6, "Sanyuanli bag market & supplier follow-up", "Compare finished bags at the downtown trading hub; revisit clothing suppliers.")
    day(7, "Lecong Furniture City (Foshan)", "Furniture, lighting and decor showrooms in Shunde.")
    day(8, "CBD Fair — day 1", "China (Guangzhou) International Building Decoration Fair: building and finishing materials, doors and windows, interior design.")
    day(9, "CBD Fair — day 2", "Meet exhibitors and collect quotes for home and building products.")
    day(10, "Longjiang furniture factories", "Factory visits behind the Lecong showrooms.")
    day(11, "CBD Fair — final day · Train to Shenzhen", "Morning at the fair, then the high-speed train to Shenzhen.")
    day(12, "Huaqiangbei Electronics Market", "Components, accessories, gadgets and finished devices.")
    day(13, "Huaqiangbei & factory visit", "Small-batch buys and samples in the morning; factory visit in the afternoon.")
    day(14, "Supplier follow-up & shipping", "Check samples and meet a freight forwarder. Farewell dinner.")
    day(15, "Depart", "Airport drop-off.")
    overview = ("A 15-day summer sourcing trip with no Canton Fair crowds: wholesale markets are open, there's less competition for suppliers' time, "
                "and it includes the CBD Fair (China International Building Decoration Fair, July 8–11, 2027, at the Canton Fair Complex) for building materials, doors and windows, and interior design — a natural fit with Lecong furniture.\n\n"
                "Early July avoids the Dragon Boat Festival closures in June and comes before the August–September typhoon peak. Expect heat (low-to-mid 30s °C / 90s °F), humidity and rain: pack light, breathable clothes and a compact umbrella.\n\n"
                "Where we go and what you can source:\n\n" + sourcing_paragraph(["clothing", "shiling", "lecong", "huaqiangbei"]) + "\n\n" + TIPS)
    included = INCLUDED_BASE + ["Visit to the CBD Fair (building and decoration materials, July 8–11)"]
    excluded = EXCLUDED_BASE + ["Canton Fair (not held in summer)"]
    policies = ("Online booking closes 60 days before departure. CBD Fair dates are set by the organizer; if they change, we adjust the itinerary. "
                "Summer is typhoon season: a storm can pause transport for a day or two, and we'll reorder visits if needed.")
    return dict(slug="summer-sourcing-july-2027", title="Summer China Business & Sourcing Experience — July 2027",
        season="Summer 2027 · July", location="Guangzhou · Foshan · Shenzhen", start_date=start.isoformat(), end_date=end.isoformat(),
        summary="15 days of wholesale sourcing in Guangzhou, Foshan and Shenzhen, with the CBD building-materials fair. No Canton Fair crowds.",
        tags="Wholesale markets • CBD Fair • Furniture • Electronics", overview=overview, itinerary=json.dumps(days), included=json.dumps(included),
        excluded=json.dumps(excluded), hotel=HOTEL, transportation=TRANSPORT, policies=policies, image="Factory-Tour-and-Production-Line-Briefing.png", sort=sort)

def trip_summer_august(sort):
    start = d(2027, 8, 8); end = start + timedelta(days=14)
    days = []
    def day(n, t, b): days.append({"day": f"Day {n} · {fmt(start + timedelta(days=n-1))}", "title": t, "body": b})
    day(1, "Arrive in Guangzhou", "Airport pickup and hotel check-in.")
    day(2, "Orientation & Shahe", "Trip briefing, payments and SIM setup, then Shahe for budget apparel. Welcome dinner.")
    day(3, "Shisanhang & Baima", "Trend fashion and kids' wear at Shisanhang, brand-quality apparel at Baima.")
    day(4, "Liuhua & Zhanxi Road", "Mixed apparel at Liuhua, watches and accessories on Zhanxi Road.")
    day(5, "Shiling Leather Town", "Bags, wallets, belts and luggage direct from the Huadu factory district, then Sanyuanli.")
    day(6, "Lecong Furniture City (Foshan)", "Furniture, lighting and decor showrooms in Shunde.")
    day(7, "Longjiang furniture factories", "Factory visits behind the Lecong showrooms.")
    day(8, "Guangzhou cross-border e-commerce fair", "If the 2027 fair keeps its usual mid-August dates: lighting, apparel, footwear, home appliances, ceramics, jewelry and hardware suppliers. Otherwise, supplier revisits.")
    day(9, "Fair day 2 or supplier follow-up", "More supplier meetings and samples.")
    day(10, "Train to Shenzhen · Huaqiangbei", "High-speed train to Shenzhen, then Huaqiangbei Electronics Market.")
    day(11, "Shenzhen Cross Border E-Commerce Fair — day 1", "Shenzhen World Exhibition & Convention Center (Bao'an): verified suppliers of consumer goods, electronics, fashion and home products, plus marketplaces and logistics providers.")
    day(12, "Shenzhen Cross Border E-Commerce Fair — day 2", "Meet suppliers and e-commerce service companies; Huaqiangbei in the evening.")
    day(13, "Shenzhen Cross Border E-Commerce Fair — day 3", "Final fair day (closes 16:30).")
    day(14, "Supplier follow-up & shipping", "Check samples and meet a freight forwarder. Farewell dinner.")
    day(15, "Depart", "Airport drop-off from Shenzhen or Hong Kong.")
    overview = ("A 15-day summer sourcing trip built around the China (Shenzhen) Cross Border E-Commerce Fair (August 18–20, 2027) and, if its 2027 dates line up, "
                "Guangzhou's mid-August cross-border e-commerce fair — strong for general merchandise and online sellers.\n\n"
                "Mid-August is peak typhoon season: a storm can pause transport for a day or two, so we keep buffer time in the plan. "
                "Tip: book an open-jaw flight into Guangzhou and out of Shenzhen or Hong Kong (our Flight service does this for you).\n\n"
                "Where we go and what you can source:\n\n" + sourcing_paragraph(["clothing", "shiling", "lecong", "huaqiangbei"]) + "\n\n" + TIPS)
    included = INCLUDED_BASE + ["Visit to the Shenzhen Cross Border E-Commerce Fair (August 18–20)"]
    excluded = EXCLUDED_BASE + ["Canton Fair (not held in summer)"]
    policies = ("Online booking closes 60 days before departure. Fair dates are set by the organizers; the Guangzhou fair's 2027 dates are not announced yet. "
                "If dates change or a storm hits, we reorder visits.")
    return dict(slug="summer-sourcing-august-2027", title="Summer China Business & Sourcing Experience — August 2027",
        season="Summer 2027 · August", location="Guangzhou · Foshan · Shenzhen", start_date=start.isoformat(), end_date=end.isoformat(),
        summary="15 days of wholesale sourcing in Guangzhou, Foshan and Shenzhen, with the Shenzhen Cross Border E-Commerce Fair. No Canton Fair crowds.",
        tags="Wholesale markets • E-commerce fair • Electronics", overview=overview, itinerary=json.dumps(days), included=json.dumps(included),
        excluded=json.dumps(excluded), hotel=HOTEL, transportation=TRANSPORT, policies=policies, image="gtt-delegation.jpg", sort=sort)

trips = [
    trip_canton("Spring", 1, d(2027, 4, 13), d(2027, 4, 15), d(2027, 4, 19), "Global-Trade-Fair-Power-Solutions.png", 1),
    trip_canton("Spring", 2, d(2027, 4, 21), d(2027, 4, 23), d(2027, 4, 27), "Trade-Show-Material-Selection-Showcase.png", 2),
    trip_canton("Spring", 3, d(2027, 4, 29), d(2027, 5, 1), d(2027, 5, 5), "Textile-Professionals-Exploring-Vibrant-Fabrics-at-Expo.png", 3),
    trip_summer_july(4),
    trip_summer_august(5),
    trip_canton("Fall", 1, d(2027, 10, 13), d(2027, 10, 15), d(2027, 10, 19), "Tech-Demo-at-the-Drone-Expo.png", 6),
    trip_canton("Fall", 2, d(2027, 10, 21), d(2027, 10, 23), d(2027, 10, 27), "Canton-Fair-Autumn-Expo-Hall.png", 7),
    trip_canton("Fall", 3, d(2027, 10, 29), d(2027, 10, 31), d(2027, 11, 4), "Canton-Fair-Autumn-Expo-Hall-1.png", 8),
]

cols = ["slug", "title", "season", "location", "start_date", "end_date", "summary", "tags", "overview", "itinerary", "included", "excluded",
        "hotel", "transportation", "policies", "image", "sort"]
out = []
for t in trips:
    vals = ", ".join(q(t[c]) if c != "sort" else str(t[c]) for c in cols)
    out.append(f"INSERT INTO trips ({', '.join(cols)}, status, capacity, visa_service_cents, flight_cents) VALUES ({vals}, 'published', 25, 150000, 150000);")
    out.append(f"INSERT INTO packages (trip_id, name, description, price_cents, deposit_pct, sort) SELECT id, 'Shared room', 'Share a hotel room with another traveler', 499900, 25, 1 FROM trips WHERE slug={q(t['slug'])};")
    out.append(f"INSERT INTO packages (trip_id, name, description, price_cents, deposit_pct, sort) SELECT id, 'Single room', 'Your own private hotel room', 549900, 25, 2 FROM trips WHERE slug={q(t['slug'])};")
print("\n".join(out))
