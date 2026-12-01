// Fixed quizzes for each system design lesson, so everyone gets the same
// questions whichever AI tool writes the lesson and grades it. Each lesson mixes
// question types (see lib/quiz.js): multiple choice, drag-to-order, drag-to-match,
// fill-in-the-diagram and estimates are checked in the extension; 1-2 written
// answers (and, for case studies, a design on the drawing board) are graded by
// the AI. Reviews and mixed review days get new AI-written questions instead.
// Keys match DESIGN_LESSONS ids.
(function (root) {
  const mc = (q, options, answer, why) => ({ type: "mc", q, options, answer, why });
  const order = (q, items, why) => ({ type: "order", q, items, why });
  const match = (q, pairs, why) => ({ type: "match", q, pairs, why });
  const fill = (q, flow, answers, extra, why) => ({ type: "fill", q, flow, answers, extra, why });
  const est = (q, answer, unit, why) => ({ type: "estimate", q, answer, unit, why });
  const free = (q) => ({ type: "free", q });
  const draw = (q) => ({ type: "draw", q });

  const LESSON_QUIZZES = {
    "how-the-web-works": [
      mc("What does DNS do when you type a URL?", ["Encrypts the connection", "Turns the domain name into an IP address", "Compresses the page", "Picks which server process handles the request"], 1, "DNS is the phone book: it maps a name like example.com to an IP address the browser can connect to."),
      mc("Which steps happen only on a NEW connection, not on a request over an already-open HTTPS connection? Select all that apply.", ["TCP handshake", "TLS handshake", "Sending the HTTP request", "Receiving the HTTP response"], [0, 1], "Keep-alive connections reuse the TCP and TLS setup, so later requests skip both handshakes."),
      mc("Why does a browser cache DNS answers and keep connections open?", ["To save round trips that add latency", "Because servers require it", "To use less memory", "So the page can load without a server"], 0, "Each lookup or handshake is at least one network round trip, often tens of milliseconds."),
      order("Put the steps of loading https://example.com in order.", ["DNS lookup for example.com", "TCP handshake", "TLS handshake", "Browser sends the HTTP GET request", "Server sends back the HTML response", "Browser renders and fetches images, CSS and JS"], "Name, then connection, then encryption, then the request itself."),
      free("A user says your site is slow only the very first time they visit it each day. Which steps of a request could explain that, and why?"),
      free("HTTPS adds a TLS handshake to every new connection. What does it cost, what does it buy you, and how do browsers reduce the cost?")
    ],
    "apis": [
      mc("In a REST API, which request best fits \"get order 42\"?", ["POST /getOrder {id: 42}", "GET /orders/42", "GET /orders?action=fetch&id=42", "PUT /orders/42"], 1, "REST models resources as URLs and uses the HTTP verb for the action."),
      mc("What does gRPC use by default to encode messages?", ["JSON", "XML", "Protocol Buffers (binary)", "CSV"], 2, "Protobuf is a compact binary format with a schema, which is part of why gRPC is fast."),
      match("Match each HTTP status code to its meaning.", [["200", "OK"], ["201", "Created"], ["400", "Bad request from the client"], ["404", "Not found"], ["503", "Service unavailable"]], "2xx success, 4xx the client's fault, 5xx the server's fault."),
      mc("Which are real advantages of REST with JSON for a public API? Select all that apply.", ["Works from any browser with no special client", "Easy to read and debug with curl", "Smallest possible message size", "Built-in streaming in both directions"], [0, 1], "Binary size and bidirectional streaming are gRPC strengths; readability and reach are REST's."),
      free("You need an API between two internal services that exchange many small messages per second. Would you pick REST with JSON or gRPC, and why?"),
      free("What do you give up when you choose gRPC instead of REST for a public API used by web browsers and outside developers?")
    ],
    "estimation": [
      mc("Roughly how long does a round trip within one data center take?", ["About 1 nanosecond", "About 0.5 milliseconds", "About 150 milliseconds", "About 1 second"], 1, "In-datacenter round trips are around half a millisecond; cross-continent ones are around 150 ms."),
      mc("Which is fastest?", ["Reading 1 MB from SSD", "Reading 1 MB sequentially from memory", "A round trip from California to Europe", "A disk seek on a spinning hard drive"], 1, "Memory is far faster than SSD, disk seeks or long network trips."),
      est("A service gets 86 million requests per day. About how many requests per second is that on average?", 1000, "requests per second", "A day has about 86,400 seconds, so 86M / 86.4K ≈ 1,000 per second."),
      est("10 million users each upload 2 photos a day at about 500 KB each. About how much new storage is that per day?", 10, "TB per day", "10M × 2 × 500 KB = 10 billion KB ≈ 10 TB a day (about 3.6 PB a year)."),
      match("Match each power of two to its approximate size.", [["2^10", "Thousand (KB)"], ["2^20", "Million (MB)"], ["2^30", "Billion (GB)"], ["2^40", "Trillion (TB)"]], "Every 10 powers of two is about 1,000x."),
      free("When is a rough back-of-the-envelope estimate good enough in an interview, and when should you slow down to be more precise?")
    ],
    "scaling": [
      mc("What is horizontal scaling?", ["Buying a bigger machine with more CPU and RAM", "Adding more machines and spreading the load across them", "Moving the database to a faster disk", "Caching results in memory"], 1, "Scale out = more machines; scale up = a bigger machine."),
      mc("What makes a web server \"stateless\"?", ["It has no database", "It keeps no per-user data in its own memory between requests", "It never writes logs", "It only serves static files"], 1, "If any server can handle any request, you can add or remove servers freely."),
      mc("Which are drawbacks of vertical scaling? Select all that apply.", ["There's a hardware limit to how big one machine gets", "One machine is a single point of failure", "It requires rewriting the app to be stateless", "Big machines cost disproportionately more"], [0, 1, 3], "Vertical scaling needs no code changes, which is exactly why teams often start with it."),
      fill("Fix the session problem when adding servers: where should sessions live?", ["Users", "Load balancer", "Web servers (stateless)", null], ["Shared session store (e.g. Redis)"], ["Each server's own memory", "The user's DNS cache"], "Moving state out of the servers lets any server handle any user."),
      free("Your web server stores logged-in users' sessions in its own memory, and you want to add a second server. What breaks, and how would you fix it?"),
      free("Why might a team scale vertically first even though horizontal scaling can go further?")
    ],
    "load-balancing": [
      mc("What can a layer 7 load balancer do that a layer 4 one can't?", ["Forward TCP packets", "Route by URL path or HTTP header", "Balance across several servers", "Use round robin"], 1, "L7 understands HTTP, so it can route /api and /images to different pools; L4 only sees IPs and ports."),
      mc("Which algorithm suits requests whose durations vary a lot?", ["Round robin", "Least connections", "Random", "Always the first server"], 1, "Least connections sends new work to the server that's least busy right now."),
      order("Put a health-check failure in order.", ["A server starts timing out", "Health checks to it fail several times in a row", "The load balancer marks it unhealthy", "Traffic goes only to the healthy servers", "The server recovers and passes checks again", "It is added back to the pool"], "Several failed checks (not one) avoid flapping on a single slow response."),
      mc("Which are downsides of sticky sessions? Select all that apply.", ["Load can become uneven", "Users lose their session if their server dies", "Requests become slower to route", "They make it hard to drain a server for deploys"], [0, 1, 3], "Sticky sessions pin users to servers, which fights the point of balancing."),
      free("One of your five servers starts timing out on every request. How should the load balancer notice and handle it?"),
      free("What are the pros and cons of sticky sessions, and what would you use instead?")
    ],
    "caching": [
      order("Put a cache-aside read on a MISS in order.", ["App checks the cache for the key", "Cache returns nothing (miss)", "App reads the value from the database", "App writes the value into the cache with a TTL", "App returns the value to the user"], "In cache-aside, the application, not the cache, loads data on a miss."),
      match("Match each caching strategy to how it writes.", [["Cache-aside", "App reads DB on a miss and fills the cache"], ["Write-through", "Write to cache and DB together, synchronously"], ["Write-back", "Write to cache now, DB later in batches"], ["TTL", "Entry expires after a set time"]], "Write-back is fastest for writes but can lose data if the cache dies."),
      mc("Thousands of requests hit the database at once when a hot cache entry expires. What is this called?", ["Cache penetration", "Thundering herd (cache stampede)", "Write amplification", "Split brain"], 1, "Fixes: let one request rebuild while others wait (a lock), refresh early, or add jitter to TTLs."),
      mc("Which eviction policy removes the item that hasn't been used for the longest time?", ["FIFO", "LRU", "LFU", "Random"], 1, "Least Recently Used is the default in many caches."),
      fill("Complete the cache-aside read path.", ["User", "App server", null, null], ["Cache (Redis)", "Database"], ["Message queue"], "Check the fast cache first; fall back to the database only on a miss."),
      free("A popular product page's cache entry expires and thousands of requests hit the database at once. How would you prevent it?"),
      free("Compare write-through and write-back caching. When would you choose each?")
    ],
    "cdn": [
      mc("How does a CDN make a site faster?", ["It compresses the database", "It serves content from servers close to the user", "It runs your backend code faster", "It replaces DNS"], 1, "Shorter physical distance means fewer milliseconds per round trip."),
      mc("In a pull CDN, what happens on the first request for a file at an edge server?", ["The edge returns 404", "The edge fetches it from your origin, caches it and serves it", "You must upload it manually first", "The user is redirected to the origin forever"], 1, "Pull CDNs fill lazily from the origin; push CDNs need you to upload ahead of time."),
      mc("What's the usual way to make sure users get a new version of app.js right after a deploy?", ["Set the TTL to zero", "Put a content hash in the file name (app.3f9a.js)", "Ask users to clear their cache", "Disable the CDN during deploys"], 1, "A new name is a new cache key, so the old file can keep a long TTL safely."),
      order("Put a request through a pull CDN on a cache MISS in order.", ["Browser asks DNS for cdn.example.com", "DNS returns a nearby edge server", "Edge server checks its cache and misses", "Edge fetches the file from the origin", "Edge caches it and returns it to the browser"], "The next user near that edge gets a cache hit."),
      mc("Which content is a good fit for CDN caching? Select all that apply.", ["Product images", "Versioned JavaScript and CSS bundles", "A user's private bank balance", "Video segments"], [0, 1, 3], "Personalized or private data usually shouldn't be cached at shared edges."),
      free("You deploy a new version of your site's JavaScript file, but some users still get the old one from the CDN. Why, and how would you avoid it?"),
      free("What is the trade-off between push and pull CDNs?")
    ],
    "sql-vs-nosql": [
      match("Match each kind of database to an example and what it's good at.", [["Relational", "Postgres: joins and transactions"], ["Document", "MongoDB: nested JSON records"], ["Key-value", "Redis or DynamoDB: fast lookup by key"], ["Wide-column", "Cassandra: huge write volume"], ["Graph", "Neo4j: relationships like friends of friends"]], "Pick by access pattern, not by hype."),
      mc("Which is a typical strength of relational databases?", ["Unlimited horizontal write scaling with no effort", "Joins and multi-row ACID transactions", "No schema at all", "Storing large video files"], 1, "SQL shines when data is related and must stay consistent."),
      mc("What do you usually give up with a simple key-value store? Select all that apply.", ["Ad hoc queries on fields other than the key", "Joins", "Fast reads by key", "Easy horizontal scaling"], [0, 1], "Key-value stores are great at lookups by key and scale well; flexible querying is what you lose."),
      mc("A new social app with profiles, posts, comments and followers. What's the sensible default?", ["A graph database for everything", "A relational database, adding specialized stores later if needed", "Only a key-value cache", "Flat files in object storage"], 1, "Start simple; the data is relational and the scale is small at first."),
      free("You're building a social app where users have profiles, posts, comments and followers. Which database would you start with, and when would you add another kind?"),
      free("What do you give up when you choose a NoSQL key-value store over a relational database?")
    ],
    "indexes": [
      mc("How does a B-tree index speed up a lookup on a table with a billion rows?", ["It keeps the table in memory", "It narrows the search in a few page reads, like binary search", "It compresses the rows", "It skips rows that are deleted"], 1, "A B-tree is shallow (3-4 levels for billions of rows), so a lookup touches only a few pages."),
      mc("What does an index cost?", ["Nothing; always add them", "Slower writes and extra storage", "Slower reads", "It prevents transactions"], 1, "Every insert or update must also update each index."),
      mc("A query does WHERE user_id = ? ORDER BY created_at DESC. Which index helps most?", ["(created_at)", "(user_id, created_at)", "(created_at, user_id)", "Separate indexes on each column"], 1, "Equality column first, then the sort column, so matching rows are already in order."),
      mc("What is a covering index?", ["An index on every column", "An index that holds all the columns a query needs, so the table isn't read", "A backup copy of an index", "An index on a primary key"], 1, "The query is answered from the index alone."),
      mc("Which queries can use an index on (last_name, first_name)? Select all that apply.", ["WHERE last_name = 'Lee'", "WHERE last_name = 'Lee' AND first_name = 'Ann'", "WHERE first_name = 'Ann'", "ORDER BY last_name, first_name"], [0, 1, 3], "A composite index works left to right; filtering only on the second column can't use it well."),
      order("Put a lookup through a B-tree index in order.", ["Start at the root page", "Follow the pointer for the key's range down one level", "Reach the leaf page that holds the key", "Follow the leaf's row pointer to read the row from the table"], "Each step is one page read, and a B-tree is only 3-4 levels deep even for billions of rows."),
      free("A query filters by user_id and sorts by created_at, and it's slow. What index would you add, and why does the column order matter?"),
      free("Why not add an index on every column?")
    ],
    "sql-queries": [
      mc("What does a LEFT JOIN from customers to orders return for a customer with no orders?", ["Nothing; the customer is dropped", "The customer with NULLs in the order columns", "An error", "A row for every order in the table"], 1, "INNER JOIN would drop them; LEFT JOIN keeps every left-side row."),
      mc("Which clause filters groups after aggregation?", ["WHERE", "HAVING", "GROUP BY", "ORDER BY"], 1, "WHERE filters rows before grouping; HAVING filters the groups (e.g. HAVING COUNT(*) > 5)."),
      order("Put the logical order SQL evaluates a query in.", ["FROM / JOIN", "WHERE", "GROUP BY", "HAVING", "SELECT", "ORDER BY", "LIMIT"], "This is why you can't use a SELECT alias in WHERE in most databases."),
      mc("Which window function gives tied rows the same number and then skips (1, 1, 3)?", ["ROW_NUMBER()", "RANK()", "DENSE_RANK()", "COUNT()"], 1, "DENSE_RANK doesn't skip (1, 1, 2); ROW_NUMBER never ties."),
      free("Given an orders table (customer_id, amount, created_at), describe how you would find each customer's most recent order."),
      free("When would you use a CTE instead of a subquery, and is there any downside?")
    ],
    "schema-design": [
      mc("What is a foreign key for?", ["Speeding up every query", "Linking a row to a row in another table and keeping that link valid", "Encrypting a column", "Making a column unique across the database"], 1, "It enforces referential integrity: you can't point to a row that doesn't exist."),
      mc("Students take many courses and courses have many students. How do you model it?", ["A course_ids list column on students", "A join table enrollments(student_id, course_id)", "Duplicate each student per course", "One giant table"], 1, "Many-to-many relationships get their own table, usually with a composite primary key."),
      mc("What problem does normalization mainly solve?", ["Slow networks", "Duplicated data that can get out of sync", "Too many indexes", "Large files"], 1, "Store each fact once, so an update can't leave copies disagreeing."),
      mc("Which are good reasons to denormalize? Select all that apply.", ["A hot read needs to avoid an expensive join", "Storing a precomputed count like comment_count", "Making writes simpler", "Saving disk space"], [0, 1], "Denormalizing speeds reads but makes writes more complex and uses more space."),
      fill("Complete the tables for an online store.", ["customers", null, "order_items", null], ["orders", "products"], ["sessions"], "customers 1→many orders, orders 1→many order_items, each item points to a product."),
      free("Design the tables for students enrolling in courses, including when they enrolled and their grade."),
      free("When would you deliberately denormalize a schema, and what does it cost you?")
    ],
    "query-performance": [
      mc("What does a \"Seq Scan\" (full table scan) in an EXPLAIN plan usually mean for a query on a big table?", ["It used an index", "It read every row, which is slow if you only need a few", "The query was cached", "The table is empty"], 1, "Look for scans on large tables where an index seek would fit."),
      mc("A page shows 50 posts and makes 51 queries. What is this called?", ["The N+1 query problem", "A deadlock", "A cache stampede", "A cartesian join"], 0, "One query for the list plus one per post for its author. Fix with a join or one IN (...) query."),
      mc("Why is OFFSET 100000 LIMIT 20 slow?", ["The database still walks past the first 100,000 rows", "LIMIT is ignored with OFFSET", "It locks the table", "It can't use any index ever"], 0, "Cursor (keyset) pagination jumps straight to WHERE id < last_seen."),
      match("Match each fix to the problem it solves.", [["Connection pool", "Opening a new DB connection per request is slow"], ["Read replica", "Too many read queries for one database"], ["Composite index", "A filter + sort query scans the table"], ["Batching with IN (...)", "N+1 queries"]], "Measure first, then apply the fix that matches the bottleneck."),
      free("A page shows 50 blog posts with their authors, and the logs show 51 database queries per page load. What is happening and how would you fix it?"),
      free("What are the trade-offs between offset pagination and cursor (keyset) pagination?")
    ],
    "transactions": [
      match("Match each letter of ACID to what it guarantees.", [["Atomicity", "All of the transaction happens or none of it"], ["Consistency", "Constraints hold before and after"], ["Isolation", "Concurrent transactions don't see each other's partial work"], ["Durability", "Committed data survives a crash"]], "Isolation is the one with levels you can tune."),
      match("Match each anomaly to what happens.", [["Dirty read", "Reading another transaction's uncommitted change"], ["Non-repeatable read", "Reading the same row twice and getting different values"], ["Phantom read", "Re-running a range query and getting new rows"], ["Lost update", "Two writers overwrite each other's change"]], "Higher isolation levels prevent more of these, at a cost in concurrency."),
      mc("Which isolation level prevents dirty, non-repeatable and phantom reads?", ["Read uncommitted", "Read committed", "Repeatable read", "Serializable"], 3, "Serializable acts as if transactions ran one at a time."),
      mc("When does optimistic locking (version check on update) work best?", ["When conflicts are rare", "When many users edit the same row constantly", "When the database has no transactions", "Never in production"], 0, "With rare conflicts, retrying the occasional loser is cheaper than locking every time."),
      free("Two users try to book the last seat on a flight at the same moment. How can a transaction or locking prevent both from getting it?"),
      free("Compare optimistic and pessimistic locking. When does each work better?")
    ],
    "replication": [
      mc("In leader-follower replication, where do writes go?", ["To any replica", "Only to the leader, which sends changes to followers", "Only to followers", "To a cache first"], 1, "Followers serve reads and take over if the leader fails."),
      mc("A user saves their profile, refreshes, and sees the old version. What's the likely cause?", ["The write failed", "The read went to a follower that hasn't caught up (replication lag)", "The browser cache is broken", "The leader crashed"], 1, "Read-your-writes fixes: read the user's own data from the leader for a short time after they write."),
      mc("What is the main cost of synchronous replication?", ["Writes wait for the follower, so they're slower and block if it's down", "Followers fall behind", "Data can be lost on failover", "Reads get slower"], 0, "Asynchronous is faster but can lose the latest writes if the leader dies."),
      order("Put a leader failover in order.", ["The leader stops responding", "Followers notice missed heartbeats", "A follower is chosen as the new leader", "Clients and other followers are pointed at the new leader", "The old leader comes back and rejoins as a follower"], "If the old leader thinks it's still in charge, you get split brain, so fencing matters."),
      mc("Which are problems multi-leader replication adds? Select all that apply.", ["Write conflicts between leaders", "Harder conflict resolution logic", "No way to scale reads", "Every write must go to a single data center"], [0, 1], "Multi-leader helps multi-region writes, but concurrent edits can conflict."),
      free("A user updates their profile and then refreshes the page, but sees the old version. How would you fix it?"),
      free("What are the trade-offs between synchronous and asynchronous replication?")
    ],
    "sharding": [
      mc("What is sharding?", ["Copying the whole database to more servers", "Splitting data across servers so each holds part of it", "Compressing old rows", "Caching queries"], 1, "Replication copies data; sharding splits it."),
      mc("You shard users by country and the US shard is overloaded. What went wrong?", ["Too many shards", "A skewed shard key created a hot shard", "Hashing was used", "The index was missing"], 1, "Pick a key that spreads load evenly, like a hash of user_id."),
      match("Match each partitioning scheme to its trade-off.", [["Range partitioning", "Fast range scans, but risk of hot ranges"], ["Hash partitioning", "Even spread, but range queries hit every shard"], ["Directory-based", "Flexible placement, but the lookup service is a dependency"]], "There's no free lunch: choose by the queries you run most."),
      mc("Which become harder after sharding? Select all that apply.", ["Joins across shards", "Transactions across shards", "Looking up a row by its shard key", "Rebalancing when adding shards"], [0, 1, 3], "Single-key lookups stay easy; anything crossing shards gets harder."),
      free("You shard a users table by country, and one country's shard is overloaded. What would you do?"),
      free("Compare range-based and hash-based partitioning.")
    ],
    "consistent-hashing": [
      est("You have 10 cache servers using hash(key) % 10 and add an 11th. Roughly what percent of keys move to a different server?", 90, "%", "Only keys whose hash gives the same remainder mod 10 and mod 11 stay put: about 1 in 11, so about 90% move."),
      est("With consistent hashing, going from 10 to 11 servers moves roughly what percent of keys?", 9, "%", "Only about 1/11 of keys, the ones the new server takes over."),
      order("Put a consistent hashing lookup in order.", ["Hash each server onto a ring", "Hash the key onto the same ring", "Walk clockwise from the key's position", "The first server reached owns the key"], "Adding a server only takes keys from its clockwise neighbor."),
      mc("Why add virtual nodes?", ["To encrypt keys", "To spread load more evenly and share a failed node's keys among many servers", "To make lookups O(1)", "To avoid hashing"], 1, "Each physical server appears many times on the ring; the cost is a bigger ring to store."),
      free("You have 10 cache servers using hash(key) % 10 and you add an 11th. What happens to the cache, and how would consistent hashing help?"),
      free("Why use virtual nodes, and what do they cost?")
    ],
    "cap": [
      mc("In practice, what does CAP force you to choose during a network partition?", ["Speed or cost", "Consistency or availability", "SQL or NoSQL", "Reads or writes"], 1, "Partitions happen, so the real choice is what to do when one does."),
      mc("During a network partition, which of these should favor consistency over availability? Select all that apply.", ["Bank account balance", "Shopping cart", "Social media like counts", "Booking the last seat on a flight"], [0, 3], "Ask: is a wrong or stale answer worse than no answer? For carts and likes, staying up matters more."),
      mc("With N = 3 replicas, which settings guarantee a read sees the latest write?", ["R = 1, W = 1", "R = 2, W = 2", "R = 1, W = 2", "R = 2, W = 1"], 1, "R + W > N means read and write sets overlap in at least one replica."),
      order("Put a quorum write with N = 3, W = 2 in order.", ["Client sends the write to a coordinator", "Coordinator forwards it to all 3 replicas", "2 replicas acknowledge", "Coordinator tells the client the write succeeded", "The third replica catches up later"], "The client only waits for W acknowledgements, not all N."),
      mc("What does eventual consistency promise?", ["All reads are always up to date", "If writes stop, replicas converge to the same value", "Writes never fail", "No data is ever lost"], 1, "Reads may be stale for a while, but they catch up."),
      free("For a shopping cart and for a bank account balance, would you favor availability or consistency during a network partition? Explain each."),
      free("What is the trade-off when you tune quorum reads and writes (R and W) in a replicated store?")
    ],
    "queues": [
      mc("What is the main benefit of a queue between two services?", ["It makes calls synchronous", "It decouples them so the producer doesn't wait and the consumer can catch up", "It removes the need for retries", "It guarantees exactly-once delivery"], 1, "Queues absorb spikes and let either side fail or scale independently."),
      mc("Why can a consumer get the same message twice with at-least-once delivery?", ["The queue is buggy", "It processed the message but crashed before acknowledging it, so it was redelivered", "Two producers sent it", "Messages are always sent twice"], 1, "So consumers should be idempotent, for example by tracking processed message ids."),
      match("Match each concept to its meaning.", [["Consumer group", "Consumers that split a topic's partitions between them"], ["Dead-letter queue", "Where messages go after failing too many times"], ["Backpressure", "Slowing producers when consumers can't keep up"], ["Partition", "An ordered slice of a topic"]], "Kafka keeps order within a partition, not across the whole topic."),
      fill("Complete the order pipeline.", ["Order service", null, null], ["Message queue (orders topic)", "Email service"], ["Load balancer"], "The order service publishes and moves on; the email service consumes at its own pace."),
      free("An order service publishes \"order placed\" events, and the email service sometimes gets the same event twice. How should the email service handle it?"),
      free("What are the trade-offs between a log-based system like Kafka and a traditional queue like RabbitMQ?")
    ],
    "idempotency": [
      mc("What does idempotent mean for an API operation?", ["It runs fast", "Doing it twice has the same effect as doing it once", "It never fails", "It has no side effects at all"], 1, "Retries are only safe for idempotent operations."),
      order("Put a safe retried payment in order.", ["Client generates an idempotency key", "Client sends Pay with the key; the request times out", "Client retries with the same key", "Server sees the key was already processed", "Server returns the saved result without charging again"], "The server stores key → result, so repeats return the same answer."),
      mc("Why add random jitter to exponential backoff?", ["To make retries faster", "So many clients that failed together don't retry at the same instant", "To guarantee exactly-once", "To avoid timeouts"], 1, "Without jitter, synchronized retries hit the recovering server in waves."),
      mc("Which HTTP methods are meant to be idempotent? Select all that apply.", ["GET", "PUT", "DELETE", "POST"], [0, 1, 2], "POST usually creates something new each time, so it needs an idempotency key to be retried safely."),
      free("A mobile app's \"Pay\" request times out and the app retries it. How do you make sure the customer is only charged once?"),
      free("Why add jitter to exponential backoff, and what happens if you retry without any backoff?")
    ],
    "rate-limiting": [
      mc("In a token bucket with capacity 10 and refill 1 token per second, what happens to a burst of 10 requests after a quiet minute?", ["All 10 are allowed", "Only 1 is allowed", "All are rejected", "They're queued for 10 seconds"], 0, "The bucket filled up while idle, so bursts up to its capacity pass."),
      match("Match each algorithm to its behavior.", [["Token bucket", "Allows bursts up to the bucket size"], ["Leaky bucket", "Smooths output to a steady rate"], ["Fixed window", "Simple counter per minute, but bursts at window edges"], ["Sliding window", "Counts the last N seconds, so no edge bursts"]], "Fixed windows can allow 2x the limit across a boundary."),
      mc("What should a rate-limited client receive?", ["200 OK with an empty body", "429 Too Many Requests, ideally with Retry-After", "500 Internal Server Error", "The connection silently dropped"], 1, "A clear 429 tells well-behaved clients when to come back."),
      fill("Where is the usual place to enforce a public API rate limit?", ["Clients", null, "API servers", "Database"], ["API gateway / edge"], ["Database trigger"], "Reject excess traffic before it costs you backend work."),
      free("Your public API is getting hammered by one customer's buggy script. Where would you enforce a rate limit, and what should that customer see?"),
      free("Compare fixed-window and sliding-window rate limiting.")
    ],
    "unique-ids": [
      mc("Why are auto-increment IDs a problem across many database servers?", ["They're too long", "Each server would hand out the same numbers unless they coordinate", "They can't be indexed", "They're not numbers"], 1, "Coordination becomes a bottleneck or single point of failure."),
      order("Put the parts of a Snowflake-style 64-bit ID in order, from most significant bits to least.", ["Timestamp in milliseconds", "Machine / worker id", "Per-millisecond sequence number"], "Timestamp first makes IDs sortable by time."),
      mc("Which are downsides of random UUIDs (v4) as primary keys? Select all that apply.", ["128 bits, larger than a 64-bit integer", "Random inserts scatter across a B-tree index", "Not sortable by creation time", "They often collide"], [0, 1, 2], "Collisions are astronomically unlikely; the costs are size and index locality."),
      est("A Snowflake ID uses 12 bits for the sequence. About how many IDs can one machine create per millisecond?", 4096, "IDs", "2^12 = 4,096 per machine per millisecond."),
      free("You need IDs for tweets that are unique across many servers and roughly sortable by time. How would you generate them?"),
      free("What are the trade-offs of random UUIDs as primary keys?")
    ],
    "api-design": [
      mc("Messages keep arriving while a user scrolls their inbox. Which pagination avoids skipped or duplicated items?", ["Offset pagination", "Cursor pagination (after the last seen id)", "Returning everything at once", "Random sampling"], 1, "Offsets shift when new rows arrive; a cursor anchors to a specific item."),
      match("Match each HTTP method to its usual meaning.", [["GET", "Read a resource"], ["POST", "Create something new"], ["PUT", "Replace a resource"], ["PATCH", "Update part of a resource"], ["DELETE", "Remove a resource"]], "Use the verb, not the URL, to say what happens."),
      mc("Which are good practices for API errors? Select all that apply.", ["A consistent JSON error shape with a code and message", "The right 4xx or 5xx status", "Returning 200 with \"error\" in the body", "Stack traces in production responses"], [0, 1], "Clients should be able to handle errors by status and code."),
      mc("Which is a common downside of putting the version in the URL (/v1/...)?", ["Clients can't see which version they use", "Resources get different URLs per version, so caches and links multiply", "It breaks HTTPS", "It can't be load balanced"], 1, "Header versioning keeps URLs stable but is less visible and harder to test in a browser."),
      free("A mobile client lists a user's messages and new messages keep arriving while they scroll. Which pagination approach would you use, and why?"),
      free("What are the trade-offs between putting the API version in the URL and putting it in a header?")
    ],
    "blob-storage": [
      mc("Why store images in object storage instead of the database?", ["Databases can't store bytes", "Large blobs bloat the DB, slow backups and cost more than cheap, durable object storage", "Object storage is always faster for every query", "It's required by HTTP"], 1, "Store the file in S3 and its metadata (owner, URL, size) in the database."),
      order("Put a direct upload with a presigned URL in order.", ["Client asks your API to upload a file", "API checks permissions and returns a presigned URL", "Client uploads the file straight to object storage", "Storage confirms (or sends an event)", "API saves the file's metadata in the database"], "Your servers never carry the bytes."),
      mc("How do you make 2 GB uploads from phones survive flaky networks?", ["Bigger timeouts", "Chunked / multipart upload, retrying only failed chunks", "Compress the video", "Upload through a WebSocket"], 1, "A failed chunk is re-sent alone, and the upload can resume later."),
      fill("Complete the upload architecture.", ["Phone app", null, null], ["API servers (presigned URL)", "Object storage (S3)"], ["Message queue"], "The API hands out permission; storage takes the bytes."),
      free("Users upload 2 GB videos from their phones and uploads often fail halfway. How would you design the upload flow?"),
      free("What are the pros and cons of letting clients upload directly to storage with presigned URLs instead of sending files through your servers?")
    ],
    "search": [
      mc("What is an inverted index?", ["A B-tree sorted in reverse", "A map from each word to the documents that contain it", "A list of deleted documents", "An index on the primary key"], 1, "To search \"red shoes\", intersect the posting lists for \"red\" and \"shoes\"."),
      order("Put indexing a product description in order.", ["Take the raw text", "Tokenize it into words", "Normalize (lowercase, stem \"running\" to \"run\")", "Add each term → document id to the inverted index"], "Queries go through the same steps so they match."),
      mc("Why is WHERE name LIKE '%shoe%' slow on a big table?", ["LIKE is deprecated", "A leading wildcard can't use a normal index, so every row is scanned", "Postgres can't search text", "It locks the table"], 1, "That's what a search engine's inverted index is for."),
      fill("Keep a search index in sync with the main database.", ["Postgres (source of truth)", null, "Indexer", null], ["Change events (CDC / queue)", "Elasticsearch"], ["CDN"], "Stream changes from the DB so search catches up within seconds."),
      free("Users search a product catalog stored in Postgres and LIKE queries are slow. How would you add a search engine like Elasticsearch, and how would you keep it in sync?"),
      free("What do you give up by serving search from a separate search index instead of the main database?")
    ],
    "realtime": [
      match("Match each technique to how it works.", [["Polling", "Client asks every few seconds"], ["Long polling", "Server holds the request open until there's news"], ["WebSockets", "A persistent two-way connection"], ["Server-sent events", "A one-way stream from server to client over HTTP"], ["Push notifications", "Delivered by Apple/Google even when the app is closed"]], "Pick by direction, frequency and whether the app is open."),
      mc("A live score page for a million viewers only needs server-to-client updates. Which fits best?", ["Polling every 100 ms", "Server-sent events (or WebSockets) fanned out through many edge servers", "Email", "A database trigger per viewer"], 1, "One-way updates are what SSE is built for; scale comes from fan-out servers."),
      mc("What makes WebSockets harder to run at scale than plain HTTP? Select all that apply.", ["Long-lived connections pin users to specific servers", "Deploys and restarts drop many connections at once", "Each connection holds memory even when idle", "They can't carry JSON"], [0, 1, 2], "Plan for reconnects with backoff and a way to route messages to the right server."),
      free("You're building a live sports score page viewed by a million people at once. Which technique would you use to push updates, and why?"),
      free("What makes WebSockets harder to run at scale than ordinary HTTP requests?")
    ],
    "microservices": [
      mc("What's usually the right call for a five-person startup's new product?", ["Microservices from day one", "A well-structured monolith, splitting out services later when there's a clear reason", "One service per developer", "Serverless functions for every endpoint"], 1, "Microservices solve organizational and scaling problems a tiny team doesn't have yet."),
      mc("Which problems do microservices add? Select all that apply.", ["Network calls that can fail or be slow", "Distributed transactions and data consistency", "Harder debugging across services", "You can't use more than one language"], [0, 1, 2], "Microservices actually let teams use different languages."),
      match("Match each piece to its job.", [["API gateway", "Single entry point: auth, routing, rate limits"], ["Service discovery", "Finds the current addresses of a service's instances"], ["Circuit breaker", "Stops calling a failing service for a while"], ["Distributed tracing", "Follows one request across services"]], "These are the tools that make distribution manageable."),
      fill("Complete the request path into a microservice system.", ["Mobile app", null, null, "Orders DB"], ["API gateway", "Orders service"], ["Shared database for every service"], "Each service owns its own data."),
      free("A five-person startup asks whether to build its new product as microservices from day one. What would you advise, and why?"),
      free("What new problems do microservices introduce that a monolith doesn't have?")
    ],
    "batch-stream": [
      mc("Which of these need stream processing rather than a batch job? Select all that apply.", ["Daily sales report", "Fraud alert within seconds", "Monthly invoice generation", "Live count of users online"], [1, 3], "Ask how fresh the answer must be: seconds means streaming, a day means batch is simpler."),
      order("Put the MapReduce word count steps in order.", ["Split the input files across workers", "Map: emit (word, 1) for every word", "Shuffle: group all pairs by word", "Reduce: sum the counts for each word", "Write the results"], "The shuffle moves data so each reducer gets all values for its keys."),
      mc("What is a tumbling window in stream processing?", ["Fixed, non-overlapping time buckets like each minute", "A window that never closes", "A sliding average over all time", "A batch job that runs nightly"], 0, "Sliding windows overlap; tumbling windows don't."),
      mc("What does the kappa architecture do differently from lambda?", ["Uses only batch", "Uses one streaming pipeline for everything, replaying the log to recompute", "Uses two databases", "Drops old data"], 1, "Lambda runs batch and stream side by side, which means two codebases to keep in sync."),
      free("You need a daily report of total sales and also an alert within seconds when fraud is detected. How would you build each?"),
      free("What are the trade-offs between the lambda and kappa architectures?")
    ],
    "observability": [
      match("Match each signal to what it's best for.", [["Metrics", "Cheap numbers over time for dashboards and alerts"], ["Logs", "Detailed events for one request or error"], ["Traces", "Where time goes across services in one request"]], "Metrics tell you something's wrong, traces where, logs why."),
      mc("Which are the four golden signals? Select all that apply.", ["Latency", "Traffic", "Errors", "Saturation", "Lines of code"], [0, 1, 2, 3], "From Google's SRE book."),
      mc("What should most pages to on-call be based on?", ["Every single error log", "User-facing symptoms like error rate or latency breaking an SLO", "CPU above 50%", "Any deploy"], 1, "Alert on symptoms users feel; investigate causes on dashboards."),
      mc("Checkout is slow only sometimes. Which metric shows it best?", ["Average latency", "p99 latency", "Request count", "Uptime"], 1, "Averages hide the slow tail that a few users are hitting."),
      free("Users report that checkout is slow, but only sometimes. How would you use logs, metrics and traces to find the cause?"),
      free("Why is alerting on every error a bad idea, and what should alerts be based on instead?")
    ],
    "reliability": [
      match("Match each term to its meaning.", [["SLI", "A measurement, like % of requests under 300 ms"], ["SLO", "The internal target for it, like 99.9%"], ["SLA", "A contract with customers, with penalties if missed"], ["Error budget", "How much failure the SLO allows"]], "SLAs are usually looser than SLOs so you have headroom."),
      est("About how many minutes of downtime per year does 99.9% availability allow?", 525, "minutes", "0.1% of 525,600 minutes ≈ 526 minutes, about 8.8 hours."),
      est("About how many minutes of downtime per year does 99.99% availability allow?", 53, "minutes", "0.01% of a year ≈ 53 minutes."),
      mc("A recommendations service your page depends on is down. What's graceful degradation?", ["Return a 500 for the whole page", "Show the page without recommendations (or with cached or popular items)", "Retry forever", "Take the site down for maintenance"], 1, "Optional features shouldn't take down core ones; timeouts and fallbacks make that possible."),
      free("Your service depends on a recommendations service that goes down. How can your service degrade gracefully instead of failing?"),
      free("Going from 99.9% to 99.99% availability: what does it cost to achieve, and when is it worth it?")
    ],
    "security": [
      mc("What's the difference between authentication and authorization?", ["They're the same", "Authentication is who you are; authorization is what you're allowed to do", "Authentication is for APIs; authorization for websites", "Authorization happens first"], 1, "Log in (authN), then check permissions (authZ) on every request."),
      mc("How should passwords be stored?", ["Encrypted with one key", "Plain text in a locked-down table", "Hashed with a slow, salted algorithm like bcrypt or Argon2", "Hashed with MD5"], 2, "Hashes can't be reversed, salts defeat precomputed tables, and slowness defeats brute force."),
      match("Match each attack to its main defense.", [["SQL injection", "Parameterized queries"], ["Cross-site scripting (XSS)", "Escape output and use a content security policy"], ["CSRF", "SameSite cookies or CSRF tokens"], ["Stolen passwords from a breach", "Salted slow hashes and MFA"]], "Most OWASP risks come down to never trusting input."),
      mc("Which are true about JWTs compared with server-side sessions? Select all that apply.", ["The server doesn't need to look anything up to verify them", "They're hard to revoke before they expire", "They're always more secure", "They can grow large if you put a lot in them"], [0, 1, 3], "Short expiry plus refresh tokens is the usual compromise."),
      free("A teammate stores user passwords encrypted with a single key in the database. What is wrong with this, and what should they do instead?"),
      free("Compare server-side sessions and JWTs for keeping users logged in.")
    ],
    "concurrency": [
      mc("Two requests read a counter of 5 and both write 6. What is this?", ["A deadlock", "A race condition (lost update)", "A memory leak", "Starvation"], 1, "The fix is an atomic update (count = count + 1), a lock, or compare-and-set."),
      mc("What is a deadlock?", ["A slow lock", "Two threads each holding a lock the other needs, so neither proceeds", "A lock that's never released after a crash", "Too many threads"], 1, "Avoid it by always taking locks in the same order."),
      order("Put a compare-and-set update in order.", ["Read the row and its version (v = 7)", "Compute the new value", "UPDATE ... SET value = new, version = 8 WHERE version = 7", "If 0 rows changed, someone else won: re-read and retry"], "No lock is held while you compute."),
      mc("Two instances of a daily job start at the same time. Which make sure only one runs? Select all that apply.", ["A distributed lock with a lease (e.g. Redis SET NX with expiry)", "A unique row like job_runs(date) that only one insert can create", "Hoping they start a few ms apart", "A leader election so only the leader schedules jobs"], [0, 1, 3], "Leases expire so a crashed holder doesn't block forever."),
      free("Two instances of a job both process the same daily batch because they start at the same time. How could you make sure only one runs?"),
      free("What are the trade-offs between using locks and using compare-and-set (optimistic) updates?")
    ],
    "url-shortener": [
      mc("Which are core functional requirements of a URL shortener? Select all that apply.", ["Create a short link for a long URL", "Redirect a short link to the long URL", "Edit the target website's content", "Optionally expire links"], [0, 1, 3], "Keep the core small, then add analytics and custom aliases."),
      est("With base62 (a-z, A-Z, 0-9), about how many distinct 7-character codes are there, in billions?", 3500, "billion", "62^7 ≈ 3.5 trillion, plenty for years of links."),
      mc("Your links get 100 times more reads than writes. What's the most important piece of the read path?", ["A bigger write database", "A cache (and CDN) in front of the database for code → URL lookups", "A message queue", "Sharding by creation date"], 1, "Hot links are served from memory; the database only sees misses."),
      mc("Which redirect keeps every click going through your servers so you can count it?", ["301 Moved Permanently", "302 Found (temporary)", "200 OK", "404"], 1, "Browsers cache 301s and skip you next time: faster, but you lose analytics."),
      fill("Complete the redirect path.", ["Browser", "Load balancer", "Redirect service", null, null], ["Cache (code → URL)", "Database"], ["Message queue"], "Cache first; database only on a miss."),
      draw("Draw the design for a URL shortener that handles 100 times more reads than writes and a few viral links. Include how short codes are generated."),
      free("Should a redirect use a 301 or a 302 status code? What does each choice cost you?")
    ],
    "design-rate-limiter": [
      mc("How do many API servers enforce one per-user limit together?", ["Each server keeps its own counter", "They share counters in a central fast store like Redis", "They ask the user's browser", "They can't; limits must be per server"], 1, "Per-server counters let a user get N times the limit across N servers."),
      mc("Two servers both read 99 for a limit of 100 and both allow a request. What fixes it?", ["Reading twice", "An atomic increment (INCR) or a Lua script that checks and increments in one step", "A longer TTL", "Sleeping between requests"], 1, "Check-then-act races need a single atomic operation."),
      order("Put a Redis fixed-window check in order.", ["Build the key user:42:minute-1030", "INCR the key (atomic)", "If the result is 1, set the key to expire in 60 s", "If the result is over the limit, return 429", "Otherwise let the request through"], "INCR returns the new count, so no separate read is needed."),
      match("Match each failure choice to when it fits.", [["Fail open", "Limits protect cost; better to serve users if Redis is down"], ["Fail closed", "Limits protect security, like login attempts"], ["Local fallback limit", "A rough per-server limit until Redis returns"]], "Decide based on what the limit is protecting."),
      free("If the Redis cluster behind your rate limiter goes down, should the limiter fail open or fail closed? Explain the trade-off."),
      free("How would you support different limits per plan (free vs paid) and change them without a deploy?")
    ],
    "news-feed": [
      match("Match each approach to how it works.", [["Fan-out on write", "Push each new post into every follower's feed cache"], ["Fan-out on read", "Pull recent posts from everyone you follow when you open the app"], ["Hybrid", "Push for most users, pull for celebrities"]], "Most big feeds use the hybrid."),
      est("A celebrity with 50 million followers posts. With pure fan-out on write and 10,000 feed writes per second, about how many minutes until every follower has it?", 83, "minutes", "50M / 10K = 5,000 s ≈ 83 minutes, which is why celebrities are pulled instead."),
      mc("Which are downsides of precomputing feeds (fan-out on write)? Select all that apply.", ["Huge write cost for users with many followers", "Wasted work for followers who never log in", "Slow feed reads", "Storage for every user's feed"], [0, 1, 3], "In exchange, reads are fast: the feed is already built."),
      fill("Complete the posting path with fan-out on write.", ["Post service", null, "Fan-out workers", null], ["Message queue", "Feed cache (per user)"], ["CDN"], "The queue lets fan-out happen in the background."),
      draw("Draw a news feed system that handles both regular users and celebrities with millions of followers."),
      free("What are the trade-offs of precomputing feeds versus building them when the user opens the app?")
    ],
    "chat": [
      mc("Why do chat apps use WebSockets?", ["They're the only way to send JSON", "The server can push new messages instantly over an open connection", "They're cached by CDNs", "They avoid the need for a database"], 1, "Polling would add delay and waste requests."),
      mc("What must a chat system track to deliver a message to a user's open connection?", ["Which chat server each online user is connected to", "The user's IP history", "Every message ever sent in memory", "The user's location"], 0, "A presence/session store maps user → server, so messages are routed to the right one."),
      order("Put delivering a message to an offline user in order.", ["Sender's message reaches a chat server", "It's saved to the message store with a sequence number", "Recipient is offline, so a push notification is sent", "Recipient reconnects and asks for messages after their last seen sequence", "Server sends the missed messages and the client acks them"], "Saving before delivering means nothing is lost."),
      mc("How do group chats usually keep messages in a consistent order?", ["Client clocks", "A per-conversation sequence number assigned by the server", "Alphabetical order", "Random order"], 1, "Client clocks drift; one sequence per conversation gives everyone the same order."),
      draw("Draw a chat system for 1:1 and group messages, including what happens when the recipient is offline."),
      free("What makes message ordering hard in group chats, and what trade-offs do the common solutions make?")
    ],
    "notifications": [
      fill("Complete the notification pipeline.", ["Triggering service", "Notification service", null, null, "APNs / FCM / email / SMS provider"], ["Message queue", "Channel workers"], ["CDN"], "Queue per channel so a slow provider doesn't block the others."),
      mc("An email provider is down for an hour. What should happen?", ["Drop those emails", "Keep them in the queue and retry with backoff (or fail over to a second provider)", "Send them as SMS instead without asking", "Crash the notification service"], 1, "Queues make retries safe; dedup keys stop repeats when the provider comes back."),
      mc("How do you avoid sending the same notification twice after retries?", ["Never retry", "Store a dedup key per notification and skip ones already sent", "Send twice and hope", "Use UDP"], 1, "Providers can time out after actually sending, so retries need dedup."),
      mc("Which belong in the notification service? Select all that apply.", ["User preferences and opt-outs", "Rate limiting per user", "Templates per channel", "Rendering the main web app"], [0, 1, 2], "Respect quiet hours and opt-outs in one place."),
      draw("Draw a notification system that sends push, email and SMS, with retries and user preferences."),
      free("What are the trade-offs of sending notifications synchronously from the service that triggers them versus through a queue?")
    ],
    "typeahead": [
      mc("How does a trie make prefix lookups fast?", ["It sorts all queries alphabetically", "Each node is a prefix, so you walk one node per typed character", "It hashes the whole query", "It caches every web page"], 1, "Store the top-k suggestions at each node so you don't search the subtree."),
      mc("Autocomplete must answer in about 100 ms. Which help? Select all that apply.", ["Precompute top suggestions per prefix", "Cache popular prefixes close to users", "Debounce keystrokes on the client", "Run a SQL LIKE query per keystroke"], [0, 1, 2], "Do the heavy work offline; serve reads from memory."),
      order("Put updating suggestion popularity in batches in order.", ["Log every search query", "Aggregate counts per query (e.g. hourly)", "Rebuild the trie with top-k per prefix", "Swap the new trie into the serving servers"], "Serving never waits on the rebuild."),
      est("If 10 million users each type 4 searches a day with about 8 keystrokes each, about how many autocomplete requests per second is that on average?", 3700, "requests per second", "10M × 4 × 8 = 320M a day ÷ 86,400 ≈ 3,700 per second (peaks several times higher)."),
      free("Search autocomplete has to respond within about 100 ms for millions of users. How would you serve it fast?"),
      free("What is the trade-off between updating suggestion popularity in real time and rebuilding it in batches?")
    ],
    "web-crawler": [
      mc("What is the URL frontier?", ["The list of pages already crawled", "The queue of URLs to crawl next, with priorities and per-host politeness", "The robots.txt file", "The search index"], 1, "It decides what to fetch next and when."),
      order("Put one crawl step in order.", ["Take a URL from the frontier", "Check robots.txt and the host's rate limit", "Fetch the page", "Check for duplicate content", "Extract links and add new ones to the frontier", "Store the page"], "Politeness is checked before every fetch."),
      mc("How do you stop hammering one small website?", ["Crawl faster to finish sooner", "One queue per host with a delay between requests to it", "Ignore robots.txt", "Use more IP addresses"], 1, "Per-host queues let you crawl many sites in parallel while being gentle with each."),
      match("Match each dedup technique to its use.", [["Hash of the URL", "Skip URLs already seen"], ["Hash of the page content", "Exact duplicate pages at different URLs"], ["SimHash / MinHash", "Near-duplicates that differ slightly"], ["Bloom filter", "Memory-cheap \"seen before?\" check with rare false positives"]], "Near-dup detection is fuzzier and costs more."),
      free("Your crawler accidentally sends hundreds of requests per second to one small website. How would you design politeness into the crawler?"),
      free("How would you detect duplicate pages, and what is the trade-off between exact and near-duplicate detection?")
    ],
    "file-storage": [
      mc("Why do sync services split files into chunks? Select all that apply.", ["Only changed chunks are re-uploaded", "Failed uploads resume from the last chunk", "Identical chunks can be deduplicated", "Chunks make files smaller on disk by themselves"], [0, 1, 2], "A one-line edit to a 1 GB file uploads a few MB, not 1 GB."),
      order("Put syncing an edited file in order.", ["Client notices the file changed", "Client splits it into chunks and hashes each one", "Client asks which hashes the server doesn't have", "Client uploads only the missing chunks", "Metadata service records the new file version", "Other devices are notified and download the changes"], "The metadata service is the source of truth for which chunks make a file."),
      mc("A file was edited on two laptops while offline. What do most sync services do?", ["Silently keep the newest", "Keep both, saving one as a \"conflicted copy\"", "Delete both", "Lock the file forever"], 1, "Losing someone's work silently is the worst outcome."),
      fill("Complete the sync architecture.", ["Desktop client", "API servers", null, null], ["Metadata DB (files, versions, chunk lists)", "Block storage (chunks by hash)"], ["Search index"], "Metadata and file bytes live in different stores."),
      draw("Draw a Dropbox-style sync service: uploading changes, storing chunks and metadata, and notifying other devices."),
      free("What are the trade-offs of deduplicating chunks across all users?")
    ],
    "video": [
      order("Put the video upload pipeline in order.", ["User uploads the original file", "It's stored in object storage", "A queue triggers transcoding jobs", "Workers produce several resolutions in short segments", "Segments and manifests are pushed to the CDN", "Viewers stream from the CDN"], "Transcoding is slow, so it runs asynchronously."),
      mc("How does adaptive bitrate streaming survive a drop from Wi-Fi to weak cellular?", ["It pauses until Wi-Fi returns", "The player switches to a lower-resolution version for the next segments", "The server compresses the current file", "It downloads the whole video first"], 1, "Short segments (a few seconds each) let the player change quality often."),
      est("A 10-minute video is stored at 5 resolutions averaging 2 Mbps. About how many MB of storage is that in total?", 750, "MB", "2 Mbps × 600 s = 1,200 Mb = 150 MB per resolution × 5 = 750 MB."),
      mc("Which are reasons to transcode on demand instead of up front? Select all that apply.", ["Most videos are rarely watched", "Saves storage and compute for unpopular formats", "First viewers get the lowest latency", "Popular videos still get cached after the first request"], [0, 1, 3], "The cost is a slower first play for an uncached format."),
      draw("Draw a video platform: upload, transcoding and streaming to millions of viewers."),
      free("What is the trade-off between transcoding every video into every format up front and transcoding on demand?")
    ],
    "ride-sharing": [
      mc("How does a geohash help find nearby drivers?", ["It encrypts locations", "Nearby points share a prefix, so you search a few grid cells instead of everyone", "It sorts drivers by rating", "It measures traffic"], 1, "Look up the rider's cell and its neighbors."),
      est("300,000 active drivers send their location every 4 seconds. About how many location updates per second is that?", 75000, "updates per second", "300,000 / 4 = 75,000 writes per second."),
      mc("Where should frequent driver location updates go?", ["A relational table with an update per ping", "An in-memory store (like Redis geo) keyed by cell, with history written asynchronously", "Email", "The CDN"], 1, "Only the latest location matters for matching, so keep it in memory."),
      match("Match each piece to its job.", [["Location service", "Takes driver pings and keeps the latest position"], ["Matching service", "Picks a driver for a ride request"], ["Geo index", "Finds drivers in nearby cells"], ["Pricing service", "Computes surge from supply and demand"]], "Matching reads the geo index; it doesn't scan all drivers."),
      free("When matching a rider to a driver, what is the trade-off between picking the closest driver right away and waiting briefly to find a better match?"),
      free("Hundreds of thousands of drivers send their location every few seconds. How would you handle that write load?")
    ],
    "leaderboard": [
      mc("Which Redis structure fits a leaderboard?", ["List", "Sorted set (ZSET)", "Hash", "String"], 1, "ZADD updates a score in O(log n); ZREVRANGE gets the top k; ZREVRANK gets a player's rank."),
      mc("What makes exact global rank hard for 100 million players?", ["Sorting is impossible", "One sorted set gets too big and hot for one node, and sharding splits the ranking", "Scores can't be integers", "Players can't be counted"], 1, "With shards, a rank means asking every shard how many scores are higher."),
      mc("Which are reasonable ways to show rank at huge scale? Select all that apply.", ["Exact top 100, approximate rank for everyone else (e.g. \"top 3%\")", "Bucket scores into ranges and count players per bucket", "Re-sort all 100 million players on every score change", "Precompute ranks periodically"], [0, 1, 3], "Players care about exact rank near the top, not at 48,213,077."),
      order("Put a score update in order.", ["Game server reports a new score", "Leaderboard service validates it", "ZADD updates the player's score in the sorted set", "Clients reading the top 100 see the change"], "Validate on the server so clients can't cheat."),
      free("A game with 100 million players wants to show each player their exact global rank. What makes this hard, and how would you approach it?"),
      free("When is an approximate rank good enough, and what do you gain by giving up exactness?")
    ],
    "ticketing": [
      mc("Why put a temporary hold on seats?", ["To sell them twice", "So a buyer can finish payment without someone else taking the seat, and unpaid seats free up later", "To slow down the site", "Because payments are instant"], 1, "Holds expire after a few minutes if payment doesn't complete."),
      order("Put buying a ticket in order.", ["User waits in the virtual queue", "User picks a seat", "System places a hold that expires in 10 minutes", "User pays", "Hold becomes a confirmed booking"], "A virtual queue keeps the spike from reaching the booking database."),
      mc("Which stop two people booking the same seat? Select all that apply.", ["UPDATE seats SET held_by = ? WHERE id = ? AND held_by IS NULL, checking rows changed", "A unique constraint on (event, seat) in bookings", "Checking availability in the browser", "A row lock (SELECT ... FOR UPDATE) in a transaction"], [0, 1, 3], "The database must be the referee; the browser can't be trusted."),
      mc("A million people try to buy 50,000 tickets in a minute. What protects the system most?", ["A bigger database", "A virtual waiting room that admits users at a rate the backend can handle", "Turning off caching", "Retrying failed requests immediately"], 1, "Admission control turns an unbounded spike into a steady flow."),
      draw("Draw a ticket booking system for a huge concert sale: the waiting room, seat holds and payments."),
      free("Compare using database transactions with row locks versus a distributed lock for reserving seats.")
    ],
    "kv-store": [
      mc("How does a Dynamo-style key-value store pick which nodes hold a key?", ["The client chooses randomly", "Consistent hashing puts the key on a ring; the next N nodes clockwise hold replicas", "A central database stores every key's location", "Alphabetical ranges"], 1, "This is the preference list for the key."),
      match("Match each technique to what it's for.", [["Hinted handoff", "Another node keeps a write for a down replica and passes it on later"], ["Quorum (R + W > N)", "Reads overlap the latest write"], ["Gossip", "Nodes share who's alive without a central server"], ["Anti-entropy with Merkle trees", "Replicas find and repair differences cheaply"], ["Vector clocks", "Detect conflicting concurrent writes"]], "Together these keep the store available without losing writes."),
      mc("What does last-write-wins give up compared with vector clocks?", ["Speed", "It can silently drop one of two concurrent writes", "Availability", "Partition tolerance"], 1, "Vector clocks keep both versions so the app (or user) can merge."),
      mc("With N = 3, W = 2, R = 2 and one replica down, what happens?", ["Writes and reads still succeed using the other two", "All writes fail", "Reads return stale data always", "The cluster shuts down"], 0, "Two of three replicas still meet both quorums."),
      free("One replica of a key is unreachable during a write. How can hinted handoff and quorum writes keep the store available and correct?"),
      free("What are the trade-offs of vector clocks versus last-write-wins for resolving conflicting writes?")
    ],
    "payments": [
      mc("Why use a double-entry ledger?", ["It's faster", "Every movement is a debit and a matching credit, so the books always balance and errors stand out", "It uses less storage", "Banks require two databases"], 1, "Entries are append-only; you fix mistakes with new entries, never edits."),
      mc("Your call to the card processor times out. What should happen?", ["Charge again immediately", "Mark the payment pending and check its status with the same idempotency key before retrying", "Tell the user it failed", "Refund the customer"], 1, "You don't know if it went through, so ask before acting."),
      order("Put a card payment in order.", ["Client sends Pay with an idempotency key", "Payment service records a pending payment", "Service calls the card processor with the same key", "Processor responds (or a webhook arrives later)", "Ledger entries are written and the payment is marked succeeded"], "The pending record means a crash midway can be recovered."),
      mc("What does reconciliation catch? Select all that apply.", ["Charges the processor made that your system didn't record", "Payments you marked paid that never settled", "Typos in product descriptions", "Fees that differ from what you expected"], [0, 1, 3], "Compare your records against the processor's settlement reports."),
      free("Your call to the card processor times out and you don't know if the charge went through. What should the system do?"),
      free("Why do payment systems run reconciliation jobs, and what is the trade-off between reconciling in real time and daily?")
    ],
    "ood": [
      order("Put the steps of a low-level design interview in order.", ["Clarify requirements and scope", "Identify the main objects (nouns)", "Define their responsibilities and relationships", "Sketch key methods and a main flow", "Discuss extensions and trade-offs"], "Don't start writing classes before agreeing on what they must do."),
      match("Match each SOLID principle to its meaning.", [["Single responsibility", "A class has one reason to change"], ["Open/closed", "Add behavior by extending, not editing"], ["Liskov substitution", "Subclasses work wherever the parent is expected"], ["Interface segregation", "Small, focused interfaces"], ["Dependency inversion", "Depend on abstractions, not concrete classes"]], "Use them as guides, not rules."),
      mc("Parking lot: how should different spot sizes and vehicle types relate?", ["One giant ParkingLot class with if/else everywhere", "A Vehicle base with Car/Bike/Truck, and spots with a size; a vehicle can fit spots of its size or bigger", "A separate lot class per vehicle", "Store everything in a map of strings"], 1, "Model the rule (fits) once, not in every caller."),
      mc("When can SOLID make a design worse?", ["Never", "When it adds layers of interfaces and classes for flexibility nobody needs", "When classes are small", "When tests exist"], 1, "YAGNI: abstract when the second use case actually shows up."),
      free("Sketch the main classes and their relationships for a parking lot that has different spot sizes and vehicle types."),
      free("When can following SOLID principles too strictly make a design worse?")
    ],
    "testing": [
      order("Put the testing pyramid in order from MOST tests to FEWEST.", ["Unit tests", "Integration tests", "End-to-end tests"], "Fast, cheap tests at the bottom; slow, brittle ones at the top."),
      mc("Which are common causes of flaky tests? Select all that apply.", ["Depending on timing or sleep()", "Tests sharing state or running in a different order", "Calling real external services", "Using assertions"], [0, 1, 2], "Make tests deterministic: fake clocks, isolated data, stubbed networks."),
      mc("What's a risk of heavy mocking in unit tests?", ["Tests run too fast", "Tests pass while the real integration is broken, and they break on every refactor", "Mocks can't return values", "It needs a database"], 1, "Mock at boundaries you own; test real collaborators where cheap."),
      match("Match each test type to an example.", [["Unit", "A function that parses a date string"], ["Integration", "The API handler writing to a real test database"], ["End-to-end", "A browser logging in and checking out"]], "Each level catches different bugs."),
      free("A test passes on your laptop but fails randomly in CI about one run in ten. What might cause it, and how would you fix it?"),
      free("What are the pros and cons of using mocks in unit tests?")
    ],
    "code-review": [
      mc("What makes a pull request easy to review? Select all that apply.", ["Small and focused on one change", "A description of what and why, and how it was tested", "Unrelated formatting changes mixed in", "Tests for the new behavior"], [0, 1, 3], "Separate refactors and formatting from behavior changes."),
      mc("A senior engineer's review comment seems wrong to you. What's the best first move?", ["Ignore it and merge", "Ask a question to understand their reasoning and explain yours, with evidence", "Escalate to your manager", "Rewrite everything their way"], 1, "Assume good intent; discuss in person if threads go back and forth."),
      mc("What's the main benefit of trunk-based development with small merges?", ["Fewer tests", "Smaller, more frequent integrations mean fewer painful merge conflicts", "No code review", "Longer release cycles"], 1, "Feature flags hide unfinished work while it's merged."),
      order("Put the parts of a good design doc in order.", ["Context and problem", "Goals and non-goals", "Proposed design", "Alternatives considered", "Rollout and risks"], "Non-goals keep the scope honest."),
      free("A senior engineer leaves a review comment you disagree with. How would you handle it?"),
      free("What is the trade-off between long-lived feature branches and trunk-based development with small, frequent merges?")
    ],
    "incidents": [
      order("Put incident response in order.", ["Alert fires and on-call acknowledges", "Assess impact and declare an incident", "Mitigate (roll back, fail over, turn off a flag)", "Confirm users have recovered", "Find the root cause", "Write a blameless postmortem with action items"], "Stop the bleeding first; investigate after."),
      mc("Errors spike right after a deploy. What's usually the fastest mitigation?", ["Debug the code live in production", "Roll back the deploy", "Restart the database", "Wait to see if it settles"], 1, "Rolling back is quick and reversible; the investigation can happen afterwards."),
      mc("Why should postmortems be blameless?", ["So nobody has to write one", "People share what really happened, so the system and process get fixed instead of hidden", "Because mistakes don't matter", "To shorten them"], 1, "Ask how the system allowed the mistake, not who made it."),
      mc("Which belong in a useful postmortem? Select all that apply.", ["Timeline of what happened", "Impact on users", "Concrete action items with owners", "The name of the person to blame"], [0, 1, 2], "Action items without owners don't get done."),
      free("You're on call and error rates spike right after a deploy. Walk through what you would do."),
      free("Why should you mitigate an incident before finding its root cause?")
    ]
  };

  const api = { LESSON_QUIZZES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof globalThis !== "undefined" ? globalThis : this);
