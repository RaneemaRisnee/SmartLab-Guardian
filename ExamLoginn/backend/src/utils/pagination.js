
function getPagination(query, { defaultLimit = 25, maxLimit = 200 } = {}) {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const requested = parseInt(query.limit, 10) || defaultLimit;
  const limit = Math.min(Math.max(requested, 1), maxLimit);

  return { page, limit, skip: (page - 1) * limit };
}


function paginatedResponse(items, total, { page, limit }) {
  return {
    items,
    pagination: {
      page,
      limit,
      total,
      pages: Math.max(Math.ceil(total / limit), 1)
    }
  };
}

module.exports = { getPagination, paginatedResponse };
