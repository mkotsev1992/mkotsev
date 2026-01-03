const express = require("express");
const router = express.Router();
const Stripe = require("stripe");

// Prices are stored/entered in EUR.

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || "sk_test_dummy");

router.post("/create-session", async (req,res)=>{
  const { items } = req.body;
  const session = await stripe.checkout.sessions.create({
    payment_method_types: ["card"],
    line_items: items.map(i=>({
      price_data:{
        currency:"eur",
        product_data:{name:i.name},
        unit_amount: Number.isInteger(i.price) ? i.price : Math.round(Number(i.price||0)*100)
      },
      quantity:i.quantity
    })),
    mode:"payment",
    success_url:"http://localhost:8080/success.html",
    cancel_url:"http://localhost:8080/cancel.html"
  });
  res.json({url:session.url});
});

module.exports = router;