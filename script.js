// Google Play store page for a package, tagged so Play Console can attribute installs to this site
function playUrl(pkg) {
    return 'https://play.google.com/store/apps/details?id=' + encodeURIComponent(pkg) + '&utm_source=kreativekoala.llc&utm_medium=website';
}

// Load products from JSON file
function loadProducts() {
    fetch('products.json')
        .then(response => response.json())
        .then(data => {
            // Load featured apps (top-tier) on About page
            const featuredGrid = document.getElementById('featured-grid');
            if (featuredGrid && Array.isArray(data.featured)) {
                featuredGrid.innerHTML = data.featured.map(app => {
                    const platforms = (app.platforms || []).map(p =>
                        `<span class="platform-badge">${p}</span>`
                    ).join('');
                    const cardContent = `
                        <div class="featured-card-header">
                            <div class="product-icon featured-icon">${app.icon}</div>
                            <div class="featured-card-titles">
                                <h3>${app.name}</h3>
                                <p class="featured-tagline">${app.tagline || ''}</p>
                            </div>
                        </div>
                        <p class="featured-description">${app.description || ''}</p>
                        <div class="featured-card-footer">
                            <div class="platforms">${platforms}</div>
                            ${app.url && !app.play ? `<span class="featured-link-arrow">Visit →</span>` : ''}
                            ${app.url && app.play ? `<a href="${app.url}" target="_blank" rel="noopener noreferrer" class="featured-link-arrow">Visit →</a>` : ''}
                            ${app.play ? `<a href="${playUrl(app.play)}" target="_blank" rel="noopener" class="play-link">Get it on Google Play</a>` : ''}
                        </div>
                    `;
                    if (app.play) {
                        return `<div class="featured-card">${cardContent}</div>`;
                    }
                    if (app.url) {
                        return `<a href="${app.url}" target="_blank" rel="noopener noreferrer" class="featured-card featured-card-link">${cardContent}</a>`;
                    }
                    return `<div class="featured-card">${cardContent}</div>`;
                }).join('');
            }

            // Load product cards on About page (filter out featured to avoid duplication)
            const featuredNames = new Set((data.featured || []).map(f => f.name));
            const productsGrid = document.getElementById('products-grid');
            if (productsGrid) {
                productsGrid.innerHTML = data.products.filter(p => !featuredNames.has(p.name)).map(product => {
                    const cardContent = `
                        <div class="product-icon">${product.icon}</div>
                        <h3>${product.name}</h3>
                        ${product.suite ? '<span class="suite-badge">Buddy Suite</span>' : ''}
                    `;
                    if (product.play) {
                        const site = product.url ? `<a href="${product.url}" target="_blank" rel="noopener noreferrer" class="product-site-link">Website</a>` : '';
                        return `<div class="product-card">${cardContent}<div class="product-card-links">${site}<a href="${playUrl(product.play)}" target="_blank" rel="noopener" class="play-link">Google Play</a></div></div>`;
                    }
                    if (product.url) {
                        return `<a href="${product.url}" target="_blank" rel="noopener noreferrer" class="product-card product-card-link">${cardContent}</a>`;
                    }
                    return `<div class="product-card">${cardContent}</div>`;
                }).join('');
            }

            // Load Buddy Suite info on About page
            const buddySuiteInfo = document.getElementById('buddy-suite-info');
            if (buddySuiteInfo && data.suites && data.suites.BuddySuite) {
                buddySuiteInfo.innerHTML = `<p>${data.suites.BuddySuite.description}</p>`;
            }

            // Load product list text on Privacy Policy page
            const privacyList = document.getElementById('product-list-privacy');
            if (privacyList) {
                // own_policy: the product has its own privacy policy and terms on its own site (Gaugemint), so it is not listed here
                const names = data.products.filter(p => !p.own_policy).map(p => p.name);
                privacyList.textContent = names.join(', ') + ', and all KreativeKoalaSolutions LLC products';
            }

            // Load product list text on Terms page
            const termsList = document.getElementById('product-list-terms');
            if (termsList) {
                const names = data.products.filter(p => !p.own_policy).map(p => p.name);
                termsList.textContent = names.join(', ');
            }
        })
        .catch(error => {
            console.error('Error loading products:', error);
        });
}

// Mobile Menu Toggle
document.addEventListener('DOMContentLoaded', function() {
    // Load products
    loadProducts();
    const mobileMenuBtn = document.querySelector('.mobile-menu-btn');
    const navLinks = document.querySelector('.nav-links');

    if (mobileMenuBtn && navLinks) {
        mobileMenuBtn.addEventListener('click', function() {
            mobileMenuBtn.classList.toggle('active');
            navLinks.classList.toggle('active');
        });

        // Close menu when clicking on a link
        navLinks.querySelectorAll('a').forEach(link => {
            link.addEventListener('click', function() {
                mobileMenuBtn.classList.remove('active');
                navLinks.classList.remove('active');
            });
        });

        // Close menu when clicking outside
        document.addEventListener('click', function(e) {
            if (!mobileMenuBtn.contains(e.target) && !navLinks.contains(e.target)) {
                mobileMenuBtn.classList.remove('active');
                navLinks.classList.remove('active');
            }
        });
    }

    // Smooth scroll for anchor links
    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', function(e) {
            e.preventDefault();
            const target = document.querySelector(this.getAttribute('href'));
            if (target) {
                target.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start'
                });
            }
        });
    });

    // Add scroll effect to navbar
    const navbar = document.querySelector('.navbar');
    if (navbar) {
        window.addEventListener('scroll', function() {
            if (window.scrollY > 50) {
                navbar.style.boxShadow = '0 4px 6px -1px rgb(0 0 0 / 0.1)';
            } else {
                navbar.style.boxShadow = 'none';
            }
        });
    }
});
