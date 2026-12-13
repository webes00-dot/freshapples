(() => {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const dateFormat = new Intl.DateTimeFormat('en-US', {
    month: 'short', year: 'numeric', timeZone: 'UTC'
  });
  const money = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'});
  const charts = [
    ['Flower', 'Flower', '#27764f', 4],
    ['Preroll', 'Pre-rolls', '#9a5925', 4],
    ['Concentrates', 'Concentrates (Pucks)', '#39728f', 15],
    ['Vape', 'Vapes', '#635494', 15],
    ['Cart', 'Carts', '#635494', 15],
    ['Pen', 'Pens', '#635494', 15],
    ['Rosin', 'Rosin', '#39728f', 15],
    ['Resin', 'Resin', '#39728f', 15],
    ['Distillate', 'Distillate', '#635494', 15]
  ];

  function monthIndex(value) {
    const [year, month] = value.split('-').map(Number);
    return year * 12 + month - 1;
  }

  function monthLabel(index) {
    return dateFormat.format(new Date(Date.UTC(Math.floor(index / 12), index % 12, 1)));
  }

  function svgElement(parent, tag, attributes, content) {
    const element = document.createElementNS(NS, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    if (content !== undefined) element.textContent = content;
    parent.append(element);
    return element;
  }

  function renderPlot(container, title, color, baseStep, points, width) {
    const first = points[0].month;
    const latest = points[points.length - 1];
    const last = latest.month;
    const largest = Math.max(...points.map(point => point.price));
    const step = baseStep * Math.max(1, Math.ceil(largest / (6 * baseStep)));
    const topPrice = 6 * step;
    const height = width < 540 ? 270 : 310;
    const left = 43;
    const right = width - 78;
    const top = 27;
    const bottom = height - 37;
    const x = month => left + (month - first) / Math.max(1, last - first) * (right - left);
    const y = price => bottom - price / topPrice * (bottom - top);

    container.replaceChildren();
    const svg = svgElement(container, 'svg', {
      viewBox: '0 0 ' + width + ' ' + height,
      role: 'img',
      'aria-label': title + ' monthly prices per gram'
    });
    svgElement(svg, 'desc', {}, title + ' was ' + money.format(latest.price) +
      ' per gram in ' + monthLabel(last) + '. ' + latest.source + '.');

    const text = (x, y, value, attrs = {}) => svgElement(svg, 'text', {
      x, y, fill: '#52685e', 'font-size': 12, ...attrs
    }, value);

    text(left, 15, 'Price per gram');
    for (let tick = 0; tick <= 6; tick++) {
      const price = tick * step;
      const row = y(price);
      svgElement(svg, 'line', {x1: left, x2: right, y1: row, y2: row, stroke: '#dce6df'});
      text(left - 9, row + 4, '$' + price, {'text-anchor': 'end'});
    }

    const maximumTicks = Math.max(2, Math.floor((right - left) / 75) + 1);
    const tickStep = Math.max(1, Math.ceil((last - first) / (maximumTicks - 1)));
    const months = [first];
    for (let month = first + tickStep; month <= last - tickStep; month += tickStep) months.push(month);
    if (last !== first) months.push(last);
    for (const month of months) {
      const col = x(month);
      svgElement(svg, 'line', {x1: col, x2: col, y1: top, y2: bottom, stroke: '#e7eeea'});
      text(col, bottom + 24, monthLabel(month), {'text-anchor': month === first ? 'start' : 'middle'});
    }

    const coordinates = point => x(point.month).toFixed(2) + ',' + y(point.price).toFixed(2);
    const sourceChanges = [];
    const d = points.map((point, index) => {
      const previous = points[index - 1];
      if (!previous || previous.month !== point.month - 1) return 'M' + coordinates(point);
      if (previous.source === point.source) return 'L' + coordinates(point);
      sourceChanges.push('M' + coordinates(previous) + 'L' + coordinates(point));
      return 'M' + coordinates(point);
    }).join(' ');
    svgElement(svg, 'path', {
      d, fill: 'none', stroke: color, 'stroke-width': 3,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round'
    });
    if (sourceChanges.length) {
      svgElement(svg, 'path', {
        d: sourceChanges.join(' '), fill: 'none', stroke: color,
        'stroke-width': 2, 'stroke-dasharray': '4 4'
      });
    }
    for (const {month, price, source, offers} of points) {
      const dot = svgElement(svg, 'circle', {
        cx: x(month), cy: y(price), r: 4.5, fill: '#fff', stroke: color, 'stroke-width': 2
      });
      const sample = offers ? ' (' + offers + ' listings)' : '';
      svgElement(dot, 'title', {}, title + ' · ' + monthLabel(month) + ' · ' +
        money.format(price) + '/g · ' + source + sample);
    }
    text(x(last) + 12, y(latest.price) + 4, money.format(latest.price) + '/g', {
      fill: color, 'font-weight': 700
    });
  }

  function buildChart([category, title, color, step], observations, host) {
    const byMonth = new Map();
    for (const row of observations) {
      const price = Number(row.price_per_gram);
      if (row.category !== category || !/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month) ||
          !Number.isFinite(price) || price <= 0) continue;
      const month = monthIndex(row.month);
      byMonth.set(month, {month, price, source: row.source, offers: row.offers});
    }
    const points = [...byMonth.values()].sort((a, b) => a.month - b.month);
    const figure = document.createElement('figure');
    figure.className = 'market-price-chart';
    const caption = document.createElement('figcaption');
    caption.textContent = title;
    figure.append(caption);
    host.append(figure);
    if (!points.length) {
      const message = document.createElement('p');
      message.textContent = 'No monthly prices available.';
      figure.append(message);
      return;
    }

    const plot = document.createElement('div');
    figure.append(plot);
    let previousWidth;
    const draw = () => {
      const width = Math.max(220, plot.clientWidth);
      if (width === previousWidth) return;
      previousWidth = width;
      renderPlot(plot, title, color, step, points, width);
    };
    draw();
    new ResizeObserver(draw).observe(plot);
  }

  async function loadObservations(path) {
    const response = await fetch(path, {cache: 'no-store'});
    if (!response.ok) throw Error('Pricing unavailable');
    const {observations} = await response.json();
    if (!Array.isArray(observations)) throw Error('Invalid price history');
    return observations;
  }

  async function start() {
    const [reference, catalog] = await Promise.allSettled([
      loadObservations('data/market-price-monthly.json'),
      loadObservations('data/market-price-catalog.json')
    ]);
    const observations = [
      ...(reference.value || []).map(row => ({
        ...row, category: row.category === 'Pre-rolls' ? 'Preroll' : row.category
      })),
      ...(catalog.value || []).map(row => ({...row, source: 'MNtrees menu median'}))
    ];
    const status = document.getElementById('history-status');
    if (!observations.length) {
      status.textContent = 'Price history temporarily unavailable.';
      return;
    }
    const host = document.getElementById('history-chart');
    host.hidden = false;
    for (const chart of charts) buildChart(chart, observations, host);
    status.textContent = reference.status === 'rejected' || catalog.status === 'rejected'
      ? 'Some price history is temporarily unavailable.' : '';
  }

  start();
})();
