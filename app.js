const express = require('express');
const mysql = require('mysql2');
const session = require('express-session');
const path = require('path');

const app = express();

// ============ MIDDLEWARE ============
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));
app.use(session({
    secret: 'roomsecret123',
    resave: false,
    saveUninitialized: true,
    cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

// ============ DATABASE CONNECTION ============
const db = mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: '',
    database: 'roomreserve'
});

db.connect(err => {
    if (err) {
        console.error('❌ Database connection failed:', err.message);
        console.error('Make sure MySQL is running in XAMPP!');
        process.exit(1);
    }
    console.log('✅ Connected to MySQL database!');
    initializeDatabase();
});

// ============ INITIALIZE DATABASE ============
function initializeDatabase() {
    // Create tables
    db.query(`
        CREATE TABLE IF NOT EXISTS users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            username VARCHAR(50) UNIQUE NOT NULL,
            password VARCHAR(255) NOT NULL,
            is_admin BOOLEAN DEFAULT FALSE,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);

    db.query(`
        CREATE TABLE IF NOT EXISTS rooms (
            id INT AUTO_INCREMENT PRIMARY KEY,
            room_number VARCHAR(10) UNIQUE NOT NULL,
            room_type VARCHAR(50) NOT NULL,
            price_per_night DECIMAL(10,2) NOT NULL,
            description TEXT,
            is_available BOOLEAN DEFAULT TRUE
        )
    `);

    db.query(`
        CREATE TABLE IF NOT EXISTS bookings (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            room_id INT NOT NULL,
            check_in_date DATE NOT NULL,
            check_out_date DATE NOT NULL,
            total_price DECIMAL(10,2) NOT NULL,
            status VARCHAR(20) DEFAULT 'CONFIRMED',
            booking_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id),
            FOREIGN KEY (room_id) REFERENCES rooms(id)
        )
    `);

    db.query(`
        CREATE TABLE IF NOT EXISTS booking_logs (
            id INT AUTO_INCREMENT PRIMARY KEY,
            booking_id INT NOT NULL,
            action VARCHAR(50) NOT NULL,
            user_id INT NOT NULL,
            log_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // Check if users exist
    db.query('SELECT COUNT(*) as count FROM users', (err, result) => {
        if (err) return;
        
        if (result[0].count === 0) {
            // Insert default users
            db.query(`INSERT INTO users (username, password, is_admin) VALUES 
                ('admin', 'admin123', TRUE),
                ('john', '123456', FALSE),
                ('sarah', '123456', FALSE)
            `);
            console.log('📝 Default users created: admin, john, sarah');
        }
    });

    // Check if rooms exist
    db.query('SELECT COUNT(*) as count FROM rooms', (err, result) => {
        if (err) return;
        
        if (result[0].count === 0) {
            // Insert default rooms
            db.query(`INSERT INTO rooms (room_number, room_type, price_per_night, description) VALUES 
                ('101', 'Standard', 100.00, 'Cozy standard room with city view'),
                ('102', 'Standard', 100.00, 'Cozy standard room with garden view'),
                ('201', 'Deluxe', 150.00, 'Spacious deluxe room with king bed'),
                ('202', 'Deluxe', 150.00, 'Spacious deluxe room with balcony'),
                ('301', 'Suite', 250.00, 'Luxury suite with living area'),
                ('302', 'Suite', 250.00, 'Luxury suite with ocean view')
            `);
            console.log('🏨 Default rooms created');
        }
    });
}

// ============ ROUTES ============

// Homepage
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Check session
app.get('/api/session', (req, res) => {
    if (req.session.userId) {
        res.json({
            loggedIn: true,
            username: req.session.username,
            isAdmin: req.session.isAdmin || false
        });
    } else {
        res.json({ loggedIn: false });
    }
});

// ⭐ REGISTER
app.post('/api/register', (req, res) => {
    const { username, password } = req.body;
    
    if (!username || !password) {
        return res.json({ success: false, message: 'All fields required!' });
    }
    
    db.query('INSERT INTO users (username, password, is_admin) VALUES (?, ?, FALSE)',
        [username, password],
        (err) => {
            if (err) {
                if (err.code === 'ER_DUP_ENTRY') {
                    return res.json({ success: false, message: 'Username already exists!' });
                }
                return res.json({ success: false, message: 'Registration failed!' });
            }
            console.log('📝 New user:', username);
            res.json({ success: true, message: 'Registration successful! Please login.' });
        });
});

// ⭐ LOGIN
app.post('/api/login', (req, res) => {
    const { username, password } = req.body;
    
    console.log('🔐 Login attempt:', username);
    
    if (!username || !password) {
        return res.json({ success: false, message: 'Username and password required!' });
    }
    
    db.query('SELECT * FROM users WHERE username = ? AND password = ?',
        [username, password],
        (err, results) => {
            if (err) {
                console.error('DB Error:', err);
                return res.json({ success: false, message: 'Database error' });
            }
            
            if (results && results.length > 0) {
                const user = results[0];
                req.session.userId = user.id;
                req.session.username = user.username;
                req.session.isAdmin = user.is_admin === 1;
                
                console.log('✅ Login success:', username);
                res.json({
                    success: true,
                    username: user.username,
                    isAdmin: user.is_admin === 1
                });
            } else {
                console.log('❌ Login failed:', username);
                res.json({ success: false, message: 'Invalid username or password!' });
            }
        });
});

// ⭐ LOGOUT
app.post('/api/logout', (req, res) => {
    req.session.destroy(err => {
        if (err) {
            return res.json({ success: false });
        }
        res.json({ success: true });
    });
});

// Get all rooms
app.get('/api/rooms', (req, res) => {
    db.query('SELECT * FROM rooms ORDER BY room_number', (err, results) => {
        if (err) {
            return res.json({ error: err.message });
        }
        res.json(results);
    });
});

// Get available rooms for dates
app.post('/api/rooms/available', (req, res) => {
    const { checkIn, checkOut } = req.body;
    
    const query = `
        SELECT * FROM rooms 
        WHERE id NOT IN (
            SELECT DISTINCT room_id FROM bookings 
            WHERE status = 'CONFIRMED'
            AND (
                (check_in_date <= ? AND check_out_date >= ?)
                OR (check_in_date <= ? AND check_out_date >= ?)
                OR (check_in_date >= ? AND check_out_date <= ?)
            )
        )
        ORDER BY room_number
    `;
    
    db.query(query, [checkOut, checkIn, checkIn, checkOut, checkIn, checkOut], (err, results) => {
        if (err) {
            return res.json({ error: err.message });
        }
        res.json(results);
    });
});

// ⭐ BOOK ROOM (ACID Transaction)
app.post('/api/book', (req, res) => {
    if (!req.session.userId) {
        return res.json({ success: false, message: 'Please login first!' });
    }
    
    const { roomId, checkIn, checkOut, totalPrice } = req.body;
    
    db.beginTransaction(err => {
        if (err) {
            return res.json({ success: false, message: 'Transaction error' });
        }
        
        // Check availability again (prevent double booking)
        const checkQuery = `
            SELECT id FROM bookings 
            WHERE room_id = ? AND status = 'CONFIRMED'
            AND (
                (check_in_date <= ? AND check_out_date >= ?)
                OR (check_in_date <= ? AND check_out_date >= ?)
                OR (check_in_date >= ? AND check_out_date <= ?)
            )
        `;
        
        db.query(checkQuery, [roomId, checkOut, checkIn, checkIn, checkOut, checkIn, checkOut], (err, results) => {
            if (err) {
                return db.rollback(() => {
                    res.json({ success: false, message: 'Error checking availability' });
                });
            }
            
            if (results.length > 0) {
                return db.rollback(() => {
                    res.json({ success: false, message: 'Room already booked for these dates!' });
                });
            }
            
            // Create booking
            db.query(
                'INSERT INTO bookings (user_id, room_id, check_in_date, check_out_date, total_price, status) VALUES (?, ?, ?, ?, ?, ?)',
                [req.session.userId, roomId, checkIn, checkOut, totalPrice, 'CONFIRMED'],
                (err, result) => {
                    if (err) {
                        return db.rollback(() => {
                            res.json({ success: false, message: 'Booking failed!' });
                        });
                    }
                    
                    // Log the booking
                    db.query('INSERT INTO booking_logs (booking_id, action, user_id) VALUES (?, ?, ?)',
                        [result.insertId, 'BOOKED', req.session.userId],
                        (err) => {
                            if (err) {
                                return db.rollback(() => {
                                    res.json({ success: false, message: 'Logging failed' });
                                });
                            }
                            
                            db.commit(err => {
                                if (err) {
                                    return db.rollback(() => {
                                        res.json({ success: false, message: 'Commit failed' });
                                    });
                                }
                                console.log(`🏨 Room ${roomId} booked by ${req.session.username}`);
                                res.json({ success: true, message: 'Room booked successfully!' });
                            });
                        });
                });
        });
    });
});

// Get my bookings
app.get('/api/bookings/my', (req, res) => {
    if (!req.session.userId) {
        return res.json({ error: 'Not logged in' });
    }
    
    const query = `
        SELECT b.*, r.room_number, r.room_type, r.price_per_night
        FROM bookings b
        JOIN rooms r ON b.room_id = r.id
        WHERE b.user_id = ?
        ORDER BY b.booking_date DESC
    `;
    
    db.query(query, [req.session.userId], (err, results) => {
        if (err) {
            return res.json({ error: err.message });
        }
        res.json(results);
    });
});

// Cancel booking
app.post('/api/bookings/cancel', (req, res) => {
    const { bookingId } = req.body;
    
    db.beginTransaction(err => {
        if (err) {
            return res.json({ success: false, message: 'Transaction error' });
        }
        
        db.query('UPDATE bookings SET status = ? WHERE id = ? AND user_id = ?',
            ['CANCELLED', bookingId, req.session.userId],
            (err, result) => {
                if (err || result.affectedRows === 0) {
                    return db.rollback(() => {
                        res.json({ success: false, message: 'Cancellation failed!' });
                    });
                }
                
                db.query('INSERT INTO booking_logs (booking_id, action, user_id) VALUES (?, ?, ?)',
                    [bookingId, 'CANCELLED', req.session.userId],
                    (err) => {
                        if (err) {
                            return db.rollback(() => {
                                res.json({ success: false, message: 'Logging failed' });
                            });
                        }
                        
                        db.commit(err => {
                            if (err) {
                                return db.rollback(() => {
                                    res.json({ success: false, message: 'Commit failed' });
                                });
                            }
                            console.log(`❌ Booking ${bookingId} cancelled`);
                            res.json({ success: true, message: 'Booking cancelled!' });
                        });
                    });
            });
    });
});

// Admin: Get all bookings
app.get('/api/admin/bookings', (req, res) => {
    if (!req.session.userId || !req.session.isAdmin) {
        return res.json({ error: 'Access denied' });
    }
    
    const query = `
        SELECT b.*, u.username, r.room_number, r.room_type
        FROM bookings b
        JOIN users u ON b.user_id = u.id
        JOIN rooms r ON b.room_id = r.id
        ORDER BY b.booking_date DESC
    `;
    
    db.query(query, (err, results) => {
        if (err) {
            return res.json({ error: err.message });
        }
        res.json(results);
    });
});

// Admin: Add room
app.post('/api/admin/rooms', (req, res) => {
    if (!req.session.userId || !req.session.isAdmin) {
        return res.json({ success: false, message: 'Access denied' });
    }
    
    const { roomNumber, roomType, price, description } = req.body;
    
    db.query('INSERT INTO rooms (room_number, room_type, price_per_night, description) VALUES (?, ?, ?, ?)',
        [roomNumber, roomType, price, description],
        (err) => {
            if (err) {
                return res.json({ success: false, message: 'Room number already exists!' });
            }
            console.log(`🏨 New room: ${roomNumber}`);
            res.json({ success: true, message: 'Room added!' });
        });
});

// Start server
const PORT = 3000;
app.listen(PORT, () => {
    console.log('');
    console.log('════════════════════════════════════════');
    console.log('🏨 ROOMRESERVE HOTEL BOOKING SYSTEM');
    console.log('════════════════════════════════════════');
    console.log(`✅ Server running at: http://localhost:${PORT}`);
    console.log('');
    console.log('📝 DEMO ACCOUNTS:');
    console.log('   👤 User:  john / 123456');
    console.log('   👤 User:  sarah / 123456');
    console.log('   🔧 Admin: admin / admin123');
    console.log('');
    console.log('Press Ctrl+C to stop');
    console.log('════════════════════════════════════════');
});