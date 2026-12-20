-- The three 2027 trips shown on the homepage. Dates and prices are not set yet:
-- add them (and at least one package) in /admin before booking opens.
INSERT OR IGNORE INTO trips (slug, title, season, location, summary, tags, overview, included, excluded, image, status, sort) VALUES
('spring-canton-fair-2027', 'Spring Canton Fair', 'Spring 2027', 'Guangzhou, China',
 'Explore thousands of products and meet manufacturers at one of the world''s major international trade exhibitions.',
 'Trade fair • Sourcing • Networking',
 'The Canton Fair, officially the China Import and Export Fair, connects international buyers with manufacturers and suppliers across a wide range of industries. Walk the fair with our team, meet suppliers and evaluate products in person.',
 '["Hotel accommodations","Breakfast and group dinners","Buses and trains","Factory visits and supplier meetings","Visa assistance"]',
 '["International flights unless your package includes them","Personal expenses","Product purchases and shipping"]',
 'Canton-Fair-Entrance-in-Motion.png', 'published', 1),
('summer-business-trip-2027', 'Summer Business Trip', 'Summer 2027', 'China',
 'Discover wholesale markets, visit factories, connect with suppliers, and experience China''s commercial hubs.',
 'Factory visits • Markets • Business',
 'A guided business trip through China''s wholesale markets and manufacturing hubs, with factory visits and supplier meetings planned around your interests.',
 '["Hotel accommodations","Breakfast and group dinners","Buses and trains","Factory visits and supplier meetings","Visa assistance"]',
 '["International flights unless your package includes them","Personal expenses","Product purchases and shipping"]',
 'Tech-Demo-at-the-Drone-Expo.png', 'published', 2),
('fall-canton-fair-2027', 'Fall Canton Fair', 'Fall 2027', 'Guangzhou, China',
 'Return to China''s premier trade exhibition to discover new products, build partnerships, and plan future inventory.',
 'Trade fair • Suppliers • Growth',
 'The autumn session of the Canton Fair. Each phase focuses on different product categories, so choose the dates that match your business.',
 '["Hotel accommodations","Breakfast and group dinners","Buses and trains","Factory visits and supplier meetings","Visa assistance"]',
 '["International flights unless your package includes them","Personal expenses","Product purchases and shipping"]',
 'Trade-Show-Material-Selection-Showcase.png', 'published', 3);
